// Test support: a seeded generator and a reference evaluator that caches nothing. Every
// optimised path in the kernel is compared with this recompute-on-read model.

/** Deterministic generator (mulberry32); the same seed gives the same sequence everywhere. */
export function random(seed: number): (bound: number) => number {
  let state = seed >>> 0;
  return (bound) => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) % bound;
  };
}

/** How one derived node of a generated graph reads the nodes before it. */
export interface DeriveSpec {
  picks: number[];
  mod: number;
}

/** A generated graph: source count and one rule per derived node. Plain data, so serialisable. */
export interface GraphSpec {
  sources: number;
  derived: DeriveSpec[];
}

/** Generate a graph whose derived nodes read a data-dependent subset in a data-dependent order. */
export function graphSpec(rnd: (bound: number) => number): GraphSpec {
  const sources = 2 + rnd(5);
  const derived = Array.from({ length: 1 + rnd(12) }, (_, index) => ({
    picks: Array.from({ length: 1 + rnd(4) }, () => rnd(sources + index)),
    mod: 2 + rnd(3),
  }));
  return { sources, derived };
}

/**
 * The derivation rule, over any way of reading node `index`. The first pick's parity chooses
 * the read order and a multiple of `mod` ends the reads early, so dependencies change with data.
 */
export function derive(spec: DeriveSpec, read: (index: number) => number): number {
  const order = read(spec.picks[0] as number) % 2 ? spec.picks.toReversed() : spec.picks;
  let total = 0;
  for (const pick of order) {
    const value = read(pick);
    total += value;
    if (value % spec.mod === 0) break;
  }
  return total;
}

/** Reference evaluation: recompute node `index` from the source values, caching nothing. */
export function reference(spec: GraphSpec, values: readonly number[], index: number): number {
  const read = (at: number): number =>
    at < spec.sources
      ? (values[at] as number)
      : derive(spec.derived[at - spec.sources] as DeriveSpec, read);
  return read(index);
}

/** Row of the collection conformance pipeline. All amounts are integer minor units. */
export interface LineItem {
  id: string;
  quantity: number;
  unitPriceMinor: number;
  department: string;
  active: boolean;
}

/** One step of a collection op-log. Plain data, replayable from any language. */
export type CollectionOp =
  | { op: 'insert'; row: LineItem }
  | { op: 'upsert'; row: LineItem }
  | { op: 'patch'; key: string; changes: Partial<LineItem> }
  | { op: 'remove'; key: string }
  | { op: 'clear' }
  | { op: 'replaceAll'; rows: LineItem[] };

/** What the conformance pipeline must report for a set of rows. */
export interface CollectionExpectation {
  size: number;
  total: number;
  activeCount: number;
  /** Per department over active rows, sorted by department: [department, count, value]. */
  groups: [string, number, number][];
}

/**
 * Reference for the pipeline `filter(active) -> groupBy(department).sum(quantity * price)`
 * plus an ungrouped total: a full recomputation from the rows.
 */
export function collectionReference(rows: Iterable<LineItem>): CollectionExpectation {
  const groups = new Map<string, [string, number, number]>();
  let size = 0;
  let total = 0;
  let activeCount = 0;
  for (const row of rows) {
    const value = row.quantity * row.unitPriceMinor;
    size++;
    total += value;
    if (!row.active) continue;
    activeCount++;
    const group = groups.get(row.department) ?? [row.department, 0, 0];
    group[1]++;
    group[2] += value;
    groups.set(row.department, group);
  }
  return {
    size,
    total,
    activeCount,
    groups: [...groups.values()].sort((a, b) => (a[0] < b[0] ? -1 : 1)),
  };
}

/** Apply one op to a plain keyed model, with the collection's semantics. Invalid ops throw. */
export function applyOp(model: Map<string, LineItem>, step: CollectionOp): void {
  if (step.op === 'insert') {
    if (model.has(step.row.id)) throw new Error('duplicate');
    model.set(step.row.id, step.row);
  } else if (step.op === 'upsert') model.set(step.row.id, step.row);
  else if (step.op === 'patch') {
    const row = model.get(step.key);
    if (!row) throw new Error('missing');
    model.set(step.key, { ...row, ...step.changes });
  } else if (step.op === 'remove') model.delete(step.key);
  else if (step.op === 'clear') model.clear();
  else {
    model.clear();
    for (const row of step.rows) model.set(row.id, row);
  }
}

/** A seeded op-log over a small key space, so inserts, updates and removes collide often. */
export function collectionOps(seed: number, length: number): CollectionOp[] {
  const rnd = random(seed);
  const departments = ['fabric', 'trim', 'thread', 'dye'];
  const row = (id: string): LineItem => ({
    id,
    quantity: rnd(20),
    unitPriceMinor: 100 * rnd(500),
    department: departments[rnd(departments.length)] as string,
    active: rnd(4) > 0,
  });
  const key = () => `K${rnd(40)}`;
  const present = new Set<string>();
  const ops: CollectionOp[] = [];
  while (ops.length < length) {
    const pick = rnd(100);
    const id = key();
    if (pick < 30) {
      if (present.has(id)) continue;
      present.add(id);
      ops.push({ op: 'insert', row: row(id) });
    } else if (pick < 45) {
      present.add(id);
      ops.push({ op: 'upsert', row: row(id) });
    } else if (pick < 80) {
      if (!present.has(id)) continue;
      const next = row(id);
      const changes: Partial<LineItem> = [
        { quantity: next.quantity },
        { department: next.department },
        { active: next.active },
        { unitPriceMinor: next.unitPriceMinor, quantity: next.quantity },
      ][rnd(4)] as Partial<LineItem>;
      ops.push({ op: 'patch', key: id, changes });
    } else if (pick < 97) {
      present.delete(id);
      ops.push({ op: 'remove', key: id });
    } else if (pick < 98) {
      present.clear();
      ops.push({ op: 'clear' });
    } else {
      const rows = Array.from(new Set(Array.from({ length: rnd(30) }, key)), row);
      present.clear();
      for (const next of rows) present.add(next.id);
      ops.push({ op: 'replaceAll', rows });
    }
  }
  return ops;
}
