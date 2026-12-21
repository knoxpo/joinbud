// Delta collection engine: keyed tables and incremental operators as plain change-in,
// change-out state machines. No imports and no reactivity, so this file is the part that
// ports to other languages; `index.ts` binds it to the signal graph.

/** Row identity. Strings and finite numbers; `1` and `'1'` are different keys. */
export type Key = string | number;

/**
 * One row-level mutation.
 * @typeParam T - Row type.
 * @typeParam K - Key type.
 */
export type RecordChange<T, K> =
  | { readonly type: 'insert'; readonly key: K; readonly current: T }
  | { readonly type: 'remove'; readonly key: K; readonly previous: T }
  | { readonly type: 'update'; readonly key: K; readonly previous: T; readonly current: T };

type Sink<T, K> = (change: RecordChange<T, K>) => void;

/** How a derived table is computed in full and maintained per change. */
export interface Plan<T, K extends Key> {
  /** The tables this one is derived from. */
  // biome-ignore lint/suspicious/noExplicitAny: an operator's input row types are its own business.
  readonly upstreams: readonly Table<any, any>[];
  /** Every row, from the upstreams' current rows. */
  compute(): Map<K, T>;
  /**
   * Apply one change of `upstreams[from]`. Must run every selector before it changes a row,
   * and must update `order` before it emits.
   */
  // biome-ignore lint/suspicious/noExplicitAny: as above.
  apply(table: Table<T, K>, change: RecordChange<any, any>, from: number): void;
  /** Row equality used when reconciling. Defaults to `Object.is`. */
  same?(left: T, right: T): boolean;
  /** Keys in output order, for an ordered table. Owned and kept current by the plan. */
  order?: K[];
}

/**
 * Keyed rows and the consumers of their changes. A derived table is built from its upstream
 * the first time someone listens and released when the last listener leaves.
 *
 * A selector that throws does not stop the mutation or other operators. The table it belongs
 * to becomes failed: `failure` holds the error, rows keep their last good state, and the next
 * upstream change recomputes it in full.
 */
export class Table<T, K extends Key> {
  readonly rows = new Map<K, T>();
  /** Number of changes emitted. Local to this table and not durable. */
  revision = 0;
  private broken = false;
  private cause: unknown = undefined;
  private readonly sinks = new Set<Sink<T, K>>();
  private readonly watchers = new Set<() => void>();
  private detach: (() => void) | undefined = undefined;

  constructor(private readonly plan?: Plan<T, K>) {}

  /** The error of this table or of the nearest failed table upstream, as `{ error }`. */
  get failure(): { readonly error: unknown } | undefined {
    if (this.broken) return { error: this.cause };
    if (this.plan)
      for (const upstream of this.plan.upstreams) if (upstream.failure) return upstream.failure;
    return undefined;
  }

  /** Whether two rows are the same for observers: identical, or equal by the plan's rule. */
  equal(left: T, right: T): boolean {
    return Object.is(left, right) || this.plan?.same?.(left, right) === true;
  }

  /** Keys in output order when this table is ordered; otherwise iterate `rows`. */
  get order(): readonly K[] | undefined {
    return this.plan?.order;
  }

  /**
   * Receive every later change. Builds a derived table on first use.
   * @param watcher - Called when `failure` appears or clears.
   */
  listen(sink: Sink<T, K>, watcher?: () => void): () => void {
    const plan = this.plan;
    if (plan && !this.detach) {
      const stops = plan.upstreams.map((upstream, from) =>
        upstream.listen(
          (change) => {
            if (this.broken) return this.reconcile();
            try {
              plan.apply(this, change, from);
            } catch (error) {
              this.fail(error);
            }
          },
          () => this.notify(),
        ),
      );
      this.detach = () => {
        for (const stop of stops) stop();
      };
      this.reconcile();
    }
    this.sinks.add(sink);
    if (watcher) this.watchers.add(watcher);
    return () => {
      const known = this.sinks.delete(sink);
      if (watcher) this.watchers.delete(watcher);
      if (!known || this.sinks.size || !this.detach) return;
      this.detach();
      this.detach = undefined;
      this.broken = false;
      this.rows.clear();
    };
  }

  /** Recompute every row and emit the difference. Clears or records a failure. */
  reconcile(): void {
    const plan = this.plan;
    if (!plan) return;
    let next: Map<K, T>;
    try {
      next = plan.compute();
    } catch (error) {
      this.fail(error);
      return;
    }
    const recovered = this.broken;
    this.broken = false;
    const rows = this.rows;
    for (const key of [...rows.keys()]) if (!next.has(key)) this.drop(key);
    for (const [key, row] of next) {
      const previous = rows.get(key);
      if (previous !== undefined && plan.same?.(previous, row)) next.set(key, previous);
      else this.put(key, row);
    }
    rows.clear();
    for (const [key, row] of next) rows.set(key, row);
    if (recovered) this.notify();
  }

  private fail(error: unknown): void {
    const already = this.broken;
    this.broken = true;
    this.cause = error;
    if (!already) this.notify();
  }

  private notify(): void {
    for (const watcher of this.watchers) watcher();
  }

  /** Insert or replace a row; an identical row is not a change. */
  put(key: K, current: T): void {
    const rows = this.rows;
    const previous = rows.get(key);
    if (previous === undefined && !rows.has(key)) {
      rows.set(key, current);
      this.emit({ type: 'insert', key, current });
    } else if (!Object.is(previous, current)) {
      rows.set(key, current);
      this.emit({ type: 'update', key, previous: previous as T, current });
    }
  }

  /** Remove a row if present. */
  drop(key: K): boolean {
    const rows = this.rows;
    const previous = rows.get(key);
    if (previous === undefined && !rows.has(key)) return false;
    rows.delete(key);
    this.emit({ type: 'remove', key, previous: previous as T });
    return true;
  }

  private emit(change: RecordChange<T, K>): void {
    // ponytail: a JavaScript number, exact to 2^53 changes; a port may use u64.
    this.revision++;
    for (const sink of this.sinks) sink(change);
  }
}

function checkKey(key: unknown): void {
  if (typeof key !== 'string' && !(typeof key === 'number' && Number.isFinite(key)))
    throw new TypeError(`Collection keys are strings or finite numbers, received ${String(key)}`);
}

/** A writable table whose keys are extracted from its rows. */
export class Source<T, K extends Key> extends Table<T, K> {
  constructor(
    private readonly keyOf: (row: T) => K,
    initial: Iterable<T> = [],
  ) {
    super();
    // Nothing to roll back in a constructor, so rows go straight into the table.
    const rows = this.rows;
    for (const row of initial) {
      const key = keyOf(row);
      checkKey(key);
      if (rows.has(key)) throw new Error(`Duplicate key ${String(key)}`);
      rows.set(key, row);
    }
  }

  // Validates every row before any is applied, so a bad batch changes nothing.
  private keyed(rows: Iterable<T>): Map<K, T> {
    const next = new Map<K, T>();
    for (const row of rows) {
      const key = this.keyOf(row);
      checkKey(key);
      if (next.has(key)) throw new Error(`Duplicate key ${String(key)}`);
      next.set(key, row);
    }
    return next;
  }

  private same(key: K, row: T): void {
    const actual = this.keyOf(row);
    if (actual !== key)
      throw new Error(
        `Row key ${String(actual)} does not match ${String(key)}; keys are immutable`,
      );
  }

  private existing(key: K): T {
    if (!this.rows.has(key)) throw new Error(`No row with key ${String(key)}`);
    return this.rows.get(key) as T;
  }

  insert(row: T): void {
    const key = this.keyOf(row);
    checkKey(key);
    if (this.rows.has(key)) throw new Error(`Duplicate key ${String(key)}`);
    this.put(key, row);
  }

  upsert(row: T): void {
    const key = this.keyOf(row);
    checkKey(key);
    this.put(key, row);
  }

  replace(key: K, row: T): void {
    this.existing(key);
    this.same(key, row);
    this.put(key, row);
  }

  patch(key: K, changes: Partial<T>): void {
    const previous = this.existing(key);
    for (const name in changes)
      if (!Object.is(changes[name], previous[name])) {
        const row = { ...previous, ...changes };
        this.same(key, row);
        this.put(key, row);
        return;
      }
  }

  remove(key: K): boolean {
    return this.drop(key);
  }

  clear(): void {
    for (const key of [...this.rows.keys()]) this.drop(key);
  }

  /** Adopt an iteration order without emitting. `keys` must be exactly the present keys. */
  reorder(keys: readonly K[]): void {
    const rows = new Map<K, T>();
    for (const key of keys) rows.set(key, this.rows.get(key) as T);
    this.rows.clear();
    for (const [key, row] of rows) this.rows.set(key, row);
  }

  /** Become exactly `rows`, in their order, as the smallest set of row changes. */
  replaceAll(rows: Iterable<T>): void {
    const next = this.keyed(rows);
    for (const key of [...this.rows.keys()]) if (!next.has(key)) this.drop(key);
    for (const [key, row] of next) this.put(key, row);
    // Every change is out; now adopt the new order without emitting anything.
    this.rows.clear();
    for (const [key, row] of next) this.rows.set(key, row);
  }
}

/** Rows of `upstream` that satisfy `predicate`, in the order they entered the view. */
export function filter<T, K extends Key>(
  upstream: Table<T, K>,
  predicate: (row: T) => boolean,
): Table<T, K> {
  return new Table<T, K>({
    upstreams: [upstream],
    compute() {
      const rows = new Map<K, T>();
      for (const [key, row] of upstream.rows) if (predicate(row)) rows.set(key, row);
      return rows;
    },
    apply(table, change: RecordChange<T, K>) {
      if (change.type !== 'remove' && predicate(change.current))
        table.put(change.key, change.current);
      else table.drop(change.key);
    },
  });
}

/** One projected row per upstream row, under the same key. */
export function map<T, U, K extends Key>(
  upstream: Table<T, K>,
  project: (row: T) => U,
): Table<U, K> {
  return new Table<U, K>({
    upstreams: [upstream],
    compute() {
      const rows = new Map<K, U>();
      for (const [key, row] of upstream.rows) rows.set(key, project(row));
      return rows;
    },
    apply(table, change: RecordChange<T, K>) {
      if (change.type === 'remove') table.drop(change.key);
      else table.put(change.key, project(change.current));
    },
    same: Object.is,
  });
}

/**
 * One group of a grouped aggregate. `value` is `NaN` when a `number` total left the safe range.
 * @typeParam G - Group key type.
 * @typeParam V - Aggregate value type.
 */
export interface Group<G, V> {
  /** Key shared by the group's rows. */
  readonly key: G;
  /** Rows in the group. */
  readonly count: number;
  /** Aggregate over the group's rows. */
  readonly value: V;
}

const safe = Number.isSafeInteger;

/**
 * Count and total per group, maintained by adding and subtracting the changed row's
 * contribution. `number` totals are exact safe integers: a result outside the safe range is
 * recomputed exactly, and is `NaN` if it truly does not fit or a contribution is not a safe
 * integer.
 * @param group - Group of a row.
 * @param contribution - Addend of a row; omit to only count.
 * @param mode - `int`: exact safe integers. `big`: `bigint`. `float`: plain floating-point
 *   addition, recomputed from every row each 65,536 changes so rounding drift stays bounded;
 *   never bit-identical to a fresh `reduce`.
 */
export function aggregate<T, K extends Key, G extends Key, V extends number | bigint>(
  upstream: Table<T, K>,
  group: (row: T) => G,
  contribution: ((row: T) => V) | undefined,
  mode: 'int' | 'big' | 'float' = 'int',
): Table<Group<G, V>, G> {
  const big = mode === 'big';
  const exact = mode === 'int';
  let drift = 0;
  const zero = (big ? 0n : 0) as V;
  const addend = contribution ?? (() => zero);
  const negate = (value: V) => (big ? -(value as bigint) : 0 - (value as number)) as V;
  const move = (table: Table<Group<G, V>, G>, key: G, count: number, delta: V) => {
    const previous = table.rows.get(key);
    const next = (previous ? previous.count : 0) + count;
    if (next === 0) return table.drop(key);
    // Both operands are the same numeric type by construction.
    const value = ((previous ? (previous.value as number) : (zero as number)) +
      (delta as number)) as V;
    // Outside the safe range, or already NaN: settle it exactly.
    if (exact ? !safe(value as number) : !big && (++drift & 0xffff) === 0) return table.reconcile();
    if (count !== 0 || !Object.is(previous?.value, value))
      table.put(key, { key, count: next, value });
  };
  return new Table<Group<G, V>, G>({
    upstreams: [upstream],
    // Exact totals. Safe integers add exactly as numbers while every partial sum stays safe;
    // a group whose sum leaves that range is redone in bigint, so order never matters.
    compute() {
      if (!exact && !big) {
        const sums = new Map<G, { key: G; count: number; value: number }>();
        for (const row of upstream.rows.values()) {
          const key = group(row);
          const sum = sums.get(key) ?? { key, count: 0, value: 0 };
          sum.count++;
          sum.value += addend(row) as number;
          sums.set(key, sum);
        }
        return sums as Map<G, Group<G, V>>;
      }
      const totals = new Map<G, { count: number; value: number | bigint; valid: boolean }>();
      for (const row of upstream.rows.values()) {
        const key = group(row);
        let total = totals.get(key);
        if (!total) {
          total = { count: 0, value: big ? 0n : 0, valid: true };
          totals.set(key, total);
        }
        total.count++;
        const value: number | bigint = addend(row);
        if (typeof value === 'bigint') total.value = (total.value as bigint) + value;
        else if (!safe(value)) total.valid = false;
        else if (typeof total.value === 'number') {
          const next: number = total.value + value;
          total.value = safe(next) ? next : BigInt(total.value) + BigInt(value);
        } else total.value += BigInt(value);
      }
      const rows = new Map<G, Group<G, V>>();
      for (const [key, { count, value, valid }] of totals) {
        let result: number | bigint;
        if (big) result = value;
        else if (!valid) result = Number.NaN;
        else if (typeof value === 'number') result = value;
        else result = safe(Number(value)) ? Number(value) : Number.NaN;
        rows.set(key, { key, count, value: result as V });
      }
      return rows;
    },
    apply(table, change: RecordChange<T, K>) {
      if (change.type === 'insert')
        return move(table, group(change.current), 1, addend(change.current));
      if (change.type === 'remove')
        return move(table, group(change.previous), -1, negate(addend(change.previous)));
      const from = group(change.previous);
      const to = group(change.current);
      const before = addend(change.previous);
      const after = addend(change.current);
      if (from === to) return move(table, to, 0, ((after as number) - (before as number)) as V);
      move(table, from, -1, negate(before));
      move(table, to, 1, after);
    },
    same: (left, right) => left.count === right.count && Object.is(left.value, right.value),
  });
}
