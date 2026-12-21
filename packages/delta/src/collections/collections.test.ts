import { expect, test } from 'bun:test';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { batch, computed, createReactiveScope, effect, flushEffects, signal } from '../index';
import { store } from '../store';
import {
  applyOp,
  type CollectionOp,
  collectionOps,
  collectionReference,
  type LineItem,
} from '../testing';
import type { RecordChange } from './core';
import { collection } from './index';

const item = (
  id: string,
  quantity: number,
  unitPriceMinor: number,
  extra: Partial<LineItem> = {},
) => ({ id, quantity, unitPriceMinor, department: 'fabric', active: true, ...extra }) as LineItem;
const lines = (initial: LineItem[] = []) => collection({ key: (row: LineItem) => row.id, initial });
const value = (row: LineItem) => row.quantity * row.unitPriceMinor;

test('A-21 COL-01/02/13: mutations validate keys and a bad bulk change applies nothing', () => {
  const items = lines([item('A', 2, 5000)]);
  expect(items.size()).toBe(1);
  expect(() => items.insert(item('A', 1, 1))).toThrow('Duplicate key A');
  items.insert(item('B', 1, 10_000));
  items.upsert(item('B', 3, 10_000));
  expect(items.get('B')?.quantity).toBe(3);
  expect(() => items.patch('Z', { quantity: 1 })).toThrow('No row with key Z');
  expect(() => items.replace('Z', item('Z', 1, 1))).toThrow('No row with key Z');
  expect(() => items.patch('A', { id: 'C' })).toThrow('keys are immutable');
  expect(() => items.replace('A', item('C', 1, 1))).toThrow('keys are immutable');
  items.replace('A', item('A', 9, 5000));
  expect(items.remove('nope')).toBe(false);
  expect(items.remove('B')).toBe(true);
  expect(() => items.replaceAll([item('X', 1, 1), item('X', 2, 2)])).toThrow('Duplicate key X');
  expect(() => collection({ key: () => Number.NaN }).insert({})).toThrow('finite numbers');
  expect(items.snapshot().map((row) => row.id)).toEqual(['A']);
  items.replaceAll([item('Y', 1, 1), item('A', 9, 5000), item('X', 1, 1)]);
  // The new order is adopted; the unchanged row keeps its identity.
  expect(items.snapshot().map((row) => row.id)).toEqual(['Y', 'A', 'X']);
  items.clear();
  expect(items.size()).toBe(0);
  expect(items.snapshot()).toEqual([]);
});

test('A-22 UNI-03: snapshots are stable, handles are cached and siblings are not notified', () => {
  const items = lines([item('A', 2, 5000), item('B', 1, 10_000)]);
  const first = items.snapshot();
  expect(items.snapshot()).toBe(first);
  expect(items.row('A')).toBe(items.row('A'));
  expect(items.field('A', 'quantity')).toBe(items.field('A', 'quantity'));
  const seen: string[] = [];
  items.row('B').subscribe(() => seen.push('row B'));
  items.field('A', 'unitPriceMinor').subscribe(() => seen.push('price A'));
  items.field('A', 'quantity').subscribe((quantity) => seen.push(`quantity A ${quantity}`));
  items.size.subscribe((size) => seen.push(`size ${size}`));
  const missing = items.row('C');
  missing.subscribe((row) => seen.push(`row C ${row?.quantity}`));
  items.patch('A', { quantity: 5 });
  items.patch('A', { quantity: 5 });
  expect(seen).toEqual(['quantity A 5']);
  expect(items.snapshot()).not.toBe(first);
  expect(first[0]?.quantity).toBe(2);
  items.insert(item('C', 7, 1));
  items.remove('C');
  items.insert(item('C', 8, 1));
  expect(seen).toEqual([
    'quantity A 5',
    'size 3',
    'row C 7',
    'size 2',
    'row C undefined',
    'size 3',
    'row C 8',
  ]);
  // A removed key's handle is dropped; a held one still follows the key.
  expect(items.row('C')).toBe(items.row('C'));
  expect(items.row('nobody')).not.toBe(items.row('nobody'));
  expect(items.count()).toBe(items.size);
});

test('A-23 COL-15: subscribeDelta delivers net changes once per batch', () => {
  const items = lines([item('A', 2, 5000), item('B', 1, 1)]);
  const sets: { from: number; to: number; changes: string[] }[] = [];
  const describe = (change: RecordChange<LineItem, string>) =>
    `${change.type} ${change.key}${change.type === 'remove' ? '' : ` ${change.current.quantity}`}`;
  const stop = items.subscribeDelta((set) =>
    sets.push({ from: set.fromRevision, to: set.toRevision, changes: set.changes.map(describe) }),
  );
  batch(() => {
    items.insert(item('T', 1, 1));
    items.remove('T');
    items.patch('A', { quantity: 3 });
    items.patch('A', { quantity: 4 });
    items.remove('B');
    items.insert(item('B', 6, 1));
  });
  expect(sets).toEqual([{ from: 0, to: 6, changes: ['update A 4', 'update B 6'] }]);
  // Rows are compared by identity: putting the same object back is no net change.
  const original = items.get('A') as LineItem;
  batch(() => {
    items.patch('A', { quantity: 9 });
    items.upsert(original);
  });
  expect(sets).toHaveLength(1);
  items.remove('A');
  expect(sets[1]?.changes).toEqual(['remove A']);
  expect(sets[1]?.from).toBe(sets[0]?.to === 6 ? 8 : -1);
  stop();
  items.clear();
  expect(sets).toHaveLength(2);
});

test('A-24 A-25 COL-03/04: filter tracks entry and exit; an identical projection is no change', () => {
  const items = lines([item('A', 2, 5000), item('B', 1, 1, { active: false })]);
  const active = items.filter((row) => row.active);
  const departments = items.map((row) => row.department);
  const seen: string[] = [];
  active.subscribeDelta((set) =>
    seen.push(...set.changes.map((change) => `${change.type} ${change.key}`)),
  );
  departments.subscribeDelta((set) =>
    seen.push(...set.changes.map((change) => `map ${change.type} ${change.key}`)),
  );
  expect(active.snapshot().map((row) => row.id)).toEqual(['A']);
  items.patch('B', { active: true });
  items.patch('A', { quantity: 3 });
  items.patch('A', { active: false });
  items.patch('A', { department: 'trim' });
  items.remove('B');
  expect(seen).toEqual([
    'insert B',
    'update A',
    'remove A',
    'map update A',
    'remove B',
    'map remove B',
  ]);
  expect(active.size()).toBe(0);
  expect(departments.get('A')).toBe('trim');
  expect(departments.row('A')()).toBe('trim');
});

test('A-26 A-28 COL-05/06 TX-05: sums are exact; overflow is an error that recovers', () => {
  const items = lines();
  const total = items.sum(value);
  const big = items.sumBig((row) => BigInt(row.quantity) * BigInt(row.unitPriceMinor));
  const average = items.average(value);
  expect([total(), big(), average(), items.count()()]).toEqual([0, 0n, null, 0]);
  items.insert(item('A', 2, 5000));
  items.insert(item('B', 1, 10_000));
  expect([total(), big(), average()]).toEqual([20_000, 20_000n, 10_000]);
  const seen: number[] = [];
  const stop = total.subscribe((sum) => seen.push(sum));
  items.patch('A', { quantity: 3 });
  // A change that leaves the total equal publishes nothing.
  batch(() => {
    items.patch('A', { quantity: 4 });
    items.patch('B', { unitPriceMinor: 5000 });
  });
  expect(seen).toEqual([25_000]);
  // The row is stored even when a subscribed aggregate fails; the listener's error surfaces
  // from the write, as for any failing listener (ADR-28).
  expect(() => items.insert(item('HUGE', 1, Number.MAX_SAFE_INTEGER))).toThrow(RangeError);
  expect(items.get('HUGE')?.quantity).toBe(1);
  items.remove('HUGE');
  expect(seen).toEqual([25_000]);
  stop();
  // Unobserved, nothing throws until the aggregate is read. Two rows that only cancel out
  // in exact arithmetic.
  items.insert(item('HUGE', 1, Number.MAX_SAFE_INTEGER));
  expect(() => total()).toThrow(RangeError);
  expect(() => average()).toThrow(RangeError);
  expect(big()).toBe(BigInt(Number.MAX_SAFE_INTEGER) + 25_000n);
  expect(items.get('HUGE')?.quantity).toBe(1);
  items.insert(item('NEG', -1, Number.MAX_SAFE_INTEGER));
  expect(total()).toBe(25_000);
  items.remove('HUGE');
  items.remove('NEG');
  expect(total()).toBe(25_000);
  // A fractional contribution is outside the domain; a selector that throws fails only its
  // own aggregate. Neither rejects the row and both recover when it leaves.
  items.insert(item('FLOAT', 1, 0.5));
  expect(() => total()).toThrow('safe integer');
  expect(() => big()).toThrow('integer');
  expect(items.size()).toBe(3);
  items.remove('FLOAT');
  expect([total(), big()]).toEqual([25_000, 25_000n]);
});

test('ADR-27: a cold build is exact when a partial sum leaves the safe range and comes back', () => {
  const max = Number.MAX_SAFE_INTEGER;
  const built = lines([item('A', 1, max), item('B', 1, 1), item('C', -1, 1)]);
  expect(built.sum(value)()).toBe(max);
  const over = lines([item('A', 1, max), item('B', 1, 1)]);
  expect(() => over.sum(value)()).toThrow(RangeError);
  const grouped = lines([
    item('A', 1, max),
    item('B', 1, 5),
    item('C', -1, 5, { department: 'fabric' }),
  ]);
  expect(
    grouped
      .groupBy((row) => row.department)
      .sum(value)
      .get('fabric')?.value,
  ).toBe(max);
});

test('A-27 COL-08: a row moves its contribution between groups; empty groups disappear', () => {
  const items = lines([item('A', 2, 5000), item('B', 1, 10_000, { department: 'trim' })]);
  const byDepartment = items.groupBy((row) => row.department).sum(value);
  const counts = items.groupBy((row) => row.department).count();
  expect(byDepartment.snapshot()).toEqual([
    { key: 'fabric', count: 1, value: 10_000 },
    { key: 'trim', count: 1, value: 10_000 },
  ]);
  const fabric = byDepartment.row('fabric');
  const seen: (number | undefined)[] = [];
  fabric.subscribe((group) => seen.push(group?.value));
  const sets: string[][] = [];
  byDepartment.subscribeDelta((set) =>
    sets.push(set.changes.map((change) => `${change.type} ${change.key}`)),
  );
  items.patch('B', { department: 'fabric' });
  expect(sets).toEqual([['remove trim', 'update fabric']]);
  expect(seen).toEqual([20_000]);
  expect(byDepartment.size()).toBe(1);
  expect(counts.get('fabric')).toEqual({ key: 'fabric', count: 2, value: 0 });
  items.patch('B', { quantity: 2 });
  expect(fabric()).toEqual({ key: 'fabric', count: 2, value: 30_000 });
  items.clear();
  expect(byDepartment.snapshot()).toEqual([]);
  expect(seen.at(-1)).toBeUndefined();
});

test('A-29 COL-14: operators build on first read and release everything on dispose', () => {
  const items = lines([item('A', 2, 5000), item('B', 1, 1)]);
  let calls = 0;
  const active = items.filter((row) => {
    calls++;
    return row.active;
  });
  const total = active.sum(value);
  items.patch('A', { quantity: 3 });
  expect(calls).toBe(0);
  expect(total()).toBe(15_001);
  expect(calls).toBe(2);
  items.patch('A', { quantity: 4 });
  expect(calls).toBe(3);
  active.dispose();
  items.patch('A', { quantity: 5 });
  expect(calls).toBe(3);
  expect(() => active.size()).toThrow('disposed');
  expect(() => active.map((row) => row)).toThrow('disposed');

  // Scope ownership: everything created inside the scope stops with it.
  const scope = createReactiveScope();
  let scoped = 0;
  const owned = scope.run(() => {
    const table = lines([item('A', 1, 1)]);
    const sum = table.sum((row) => {
      scoped++;
      return value(row);
    });
    return { table, sum };
  });
  expect(owned.sum()).toBe(1);
  scope.dispose();
  expect(() => owned.table.insert(item('B', 1, 1))).toThrow('disposed');
  expect(scoped).toBe(1);
});

test('TX-06: a throwing selector fails its own operator and everything downstream, then recovers', () => {
  const items = lines([item('A', 2, 5000), item('B', 1, 1)]);
  const picky = items.filter((row) => {
    if (row.quantity < 0) throw new Error('negative quantity');
    return row.active;
  });
  const pickyTotal = picky.sum(value);
  const plainTotal = items.sum(value);
  const seen: string[] = [];
  plainTotal.subscribe((sum) => seen.push(`plain ${sum}`));
  expect([pickyTotal(), plainTotal()]).toEqual([10_001, 10_001]);
  items.patch('B', { quantity: -1 });
  // The row is stored, the unrelated aggregate is right, the failed chain says so.
  expect(seen).toEqual(['plain 9999']);
  expect(() => picky.size()).toThrow('negative quantity');
  expect(() => picky.row('A')()).toThrow('negative quantity');
  expect(() => pickyTotal()).toThrow('negative quantity');
  items.patch('A', { quantity: 3 });
  expect(() => pickyTotal()).toThrow('negative quantity');
  items.patch('B', { quantity: 4 });
  expect([pickyTotal(), plainTotal(), picky.size()]).toEqual([15_004, 15_004, 2]);
  // A view that cannot even be built reports the error on read and recovers the same way.
  items.patch('B', { quantity: -1 });
  const late = items.filter((row) => {
    if (row.quantity < 0) throw new Error('late');
    return true;
  });
  expect(() => late.snapshot()).toThrow('late');
  items.patch('B', { quantity: 1 });
  expect(late.size()).toBe(2);
});

test('ADR-28: operators and mutations are rejected inside a computation', () => {
  const items = lines([item('A', 2, 5000)]);
  expect(() => computed(() => items.filter((row) => row.active).size())()).toThrow(
    'outside computed',
  );
  const trigger = signal(0);
  const bad = computed(() => {
    trigger();
    items.insert(item('B', 1, 1));
    return 1;
  });
  expect(() => bad()).toThrow('cannot write a signal');
  expect(items.get('B')).toBeUndefined();
  // A selector's own signal reads never subscribe the code that mutated the collection.
  const rate = signal(2);
  const scaled = items.sum((row) => row.quantity * rate());
  expect(scaled()).toBe(4);
  const scope = createReactiveScope();
  scope.activate();
  let runs = 0;
  scope.run(() =>
    effect(() => {
      runs++;
      items.upsert(item('C', 1, 1));
    }),
  );
  flushEffects(scope);
  rate.set(3);
  flushEffects(scope);
  expect(runs).toBe(1);
  scope.dispose();
});

test('ADR-28 strict: a selector that reads a signal fails its operator instead of going stale', () => {
  const rate = signal(2);
  const loose = lines([item('A', 2, 5000)]);
  const stale = loose.sum((row) => row.quantity * rate());
  expect(stale()).toBe(4);
  rate.set(3);
  // The default: the read is not tracked, so the total silently keeps the old rate.
  expect(stale()).toBe(4);

  const items = collection({
    key: (row: LineItem) => row.id,
    initial: [item('A', 2, 5000)],
    strict: true,
  });
  const scaled = items.sum((row) => row.quantity * rate());
  const viaFilter = items.filter((row) => row.quantity > rate()).map((row) => row.id);
  const byRate = items.groupBy((row) => (rate() > 2 ? row.department : 'all')).count();
  const fine = items.filter((row) => row.active).sum(value);
  expect(() => scaled()).toThrow('selector read a signal');
  expect(() => viaFilter.size()).toThrow('selector read a signal');
  expect(() => byRate.snapshot()).toThrow('selector read a signal');
  expect(fine()).toBe(10_000);
  // Nothing was subscribed by the probe, and the mutation itself is unaffected.
  items.patch('A', { quantity: 3 });
  expect(fine()).toBe(15_000);
  expect(() => scaled()).toThrow('selector read a signal');
  // Capturing the value outside the selector is the supported form.
  const factor = rate.peek();
  expect(items.sum((row) => row.quantity * factor)()).toBe(9);
  expect(items.sum((row) => row.quantity * rate.peek())()).toBe(9);
});

test('COL-14 ADR-28 release: a derived view lets go a tick after its last subscriber leaves', async () => {
  const tick = () => Promise.resolve();
  const items = lines([item('A', 2, 5000), item('B', 1, 1)]);
  let predicates = 0;
  let selections = 0;
  const active = items.filter((row) => {
    predicates++;
    return row.active;
  });
  const total = active.sum((row) => {
    selections++;
    return value(row);
  });
  const rowA = active.row('A');

  // Rule 4: read but never subscribed, so it stays built and updates stay incremental.
  expect(total()).toBe(10_001);
  await tick();
  predicates = selections = 0;
  items.patch('A', { quantity: 3 });
  expect([predicates, selections]).toEqual([1, 2]);

  // Rule 3: a subscriber that comes back within the tick prevents the release.
  let stop = total.subscribe(() => {});
  stop();
  stop = total.subscribe(() => {});
  await tick();
  predicates = selections = 0;
  items.patch('A', { quantity: 4 });
  expect([predicates, selections]).toEqual([1, 2]);

  // Rules 2 and 3: the last subscriber leaves, and after a tick the whole chain is released,
  // upstream filter included. Changes cost nothing while released.
  stop();
  expect(total()).toBe(20_001);
  await tick();
  predicates = selections = 0;
  items.patch('A', { quantity: 5 });
  items.insert(item('C', 1, 10));
  expect([predicates, selections]).toEqual([0, 0]);

  // Rule 5: the next read rebuilds from every row, and handles from before still work.
  expect(total()).toBe(25_011);
  expect([predicates, selections]).toEqual([3, 3]);
  expect(rowA()?.quantity).toBe(5);
  expect(active.size()).toBe(3);

  // A subscribeDelta listener is a subscriber too.
  const stopDelta = active.subscribeDelta(() => {});
  const stopSize = active.size.subscribe(() => {});
  stopSize();
  await tick();
  predicates = 0;
  items.patch('B', { quantity: 2 });
  expect(predicates).toBe(1);
  const cached = active.row('B');
  expect(active.row('B')).toBe(cached);
  stopDelta();
  await tick();
  // The view's own state is gone (its handle cache is empty). Its table is still maintained,
  // because the sum rebuilt above by a plain read is built on top of it.
  expect(active.row('B')).not.toBe(cached);
  predicates = 0;
  items.patch('B', { quantity: 3 });
  expect(predicates).toBe(1);
  expect(total()).toBe(25_013);
  expect(cached()?.quantity).toBe(3);

  // A view observed only through `size` is released too (found by the React fixture).
  let sized = 0;
  const viaSize = items.filter((row) => {
    sized++;
    return row.active;
  });
  viaSize.size.subscribe(() => {})();
  await tick();
  sized = 0;
  items.patch('B', { quantity: 4 });
  expect(sized).toBe(0);
  items.patch('B', { quantity: 3 });

  // Rule 1: the source collection is never released.
  const handle = items.row('A');
  items.row('A').subscribe(() => {})();
  await tick();
  expect(items.row('A')).toBe(handle);
  expect(items.size()).toBe(3);

  // A disposed view stays disposed.
  const gone = items.map((row) => row.id);
  gone.size.subscribe(() => {})();
  gone.dispose();
  await tick();
  expect(() => gone.size()).toThrow('disposed');
});

test('COL-01 subscribeRow: per-key notification without a signal per row', async () => {
  const items = lines([item('A', 1, 1), item('B', 1, 1)]);
  const told: string[] = [];
  const stopA = items.subscribeRow('A', () => told.push(`A ${items.get('A')?.quantity}`));
  const stopA2 = items.subscribeRow('A', () => told.push('A again'));
  items.subscribeRow('C', () => told.push(`C ${items.get('C')?.quantity}`));
  items.patch('B', { quantity: 5 });
  expect(told).toEqual([]);
  batch(() => {
    items.patch('A', { quantity: 2 });
    items.insert(item('C', 7, 1));
    expect(told).toEqual([]);
  });
  expect(told).toEqual(['A 2', 'A again', 'C 7']);
  stopA();
  stopA();
  items.patch('A', { quantity: 3 });
  items.remove('C');
  expect(told.slice(3)).toEqual(['A again', 'C undefined']);
  stopA2();
  items.patch('A', { quantity: 4 });
  expect(told).toHaveLength(5);
  // On a derived view: it counts as a subscriber for the release rule, and a failure is told.
  let predicates = 0;
  const big = items.filter((row) => {
    predicates++;
    if (row.quantity < 0) throw new Error('negative');
    return row.quantity > 2;
  });
  const seen: (number | undefined | string)[] = [];
  const stop = big.subscribeRow('A', () => {
    try {
      seen.push(big.row('A')()?.quantity);
    } catch (error) {
      seen.push(String(error));
    }
  });
  items.patch('A', { quantity: 9 });
  items.patch('B', { quantity: -1 });
  items.patch('B', { quantity: 1 });
  expect(seen).toEqual([9, 'Error: negative', 9]);
  stop();
  await Promise.resolve();
  predicates = 0;
  items.patch('A', { quantity: 10 });
  expect(predicates).toBe(0);
});

test('A-30 T-03: one changed row costs a constant number of selector calls at 100,000 rows', () => {
  const items = lines(
    Array.from({ length: 100_000 }, (_, index) => item(`I${index}`, 1 + (index % 7), 100)),
  );
  let selections = 0;
  let predicates = 0;
  const total = items
    .filter((row) => {
      predicates++;
      return row.active;
    })
    .sum((row) => {
      selections++;
      return value(row);
    });
  const before = total();
  expect([predicates, selections]).toEqual([100_000, 100_000]);
  predicates = selections = 0;
  for (let step = 0; step < 100; step++) items.patch(`I${step * 997}`, { quantity: 50 });
  expect(total()).toBeGreaterThan(before);
  // Per change: one predicate, and the old and the new contribution.
  expect([predicates, selections]).toEqual([100, 200]);
});

test('A-20 PRD §16: the invoice fixture spans a collection, a store field and signals', () => {
  const invoice = store({ customerId: 'C001', taxBasisPoints: 1800 });
  const items = collection({
    key: (row: { id: string; quantity: number; unitPriceMinor: number }) => row.id,
    initial: [
      { id: 'A', quantity: 2, unitPriceMinor: 5000 },
      { id: 'B', quantity: 1, unitPriceMinor: 10_000 },
    ],
  });
  const discountMinor = signal(0);
  let contributions = 0;
  const subtotal = items.sum((row) => {
    contributions++;
    return row.quantity * row.unitPriceMinor;
  });
  const taxRate = invoice.field('taxBasisPoints');
  const base = computed(() => subtotal() - discountMinor());
  const tax = computed(() => Math.round((base() * taxRate()) / 10_000));
  const total = computed(() => base() + tax());
  const seen: string[] = [];
  total.subscribe((amount) => seen.push(`total ${amount}`));
  invoice.field('customerId').subscribe(() => seen.push('customer'));
  items.row('B').subscribe(() => seen.push('row B'));
  expect(subtotal()).toBe(20_000);
  contributions = 0;
  batch(() => {
    items.patch('A', { quantity: 3 });
    discountMinor.set(500);
  });
  expect([subtotal(), base(), tax(), total()]).toEqual([25_000, 24_500, 4410, 28_910]);
  expect(seen).toEqual(['total 28910']);
  expect(contributions).toBe(2);
  // Tax and discount do not touch per-row contributions.
  taxRate.set(2000);
  discountMinor.set(0);
  expect(contributions).toBe(2);
  expect(total()).toBe(30_000);
});

function run(ops: CollectionOp[], check: (step: number, actual: object, expected: object) => void) {
  const items = lines();
  const active = items.filter((row) => row.active);
  const groups = active.groupBy((row) => row.department).sum(value);
  const total = items.sum(value);
  const model = new Map<string, LineItem>();
  const mirror = new Map<string, LineItem>();
  items.subscribeDelta((set) => {
    for (const change of set.changes)
      if (change.type === 'remove') mirror.delete(change.key);
      else mirror.set(change.key, change.current);
  });
  const apply = (step: CollectionOp) => {
    applyOp(model, step);
    if (step.op === 'insert') items.insert(step.row);
    else if (step.op === 'upsert') items.upsert(step.row);
    else if (step.op === 'patch') items.patch(step.key, step.changes);
    else if (step.op === 'remove') items.remove(step.key);
    else if (step.op === 'clear') items.clear();
    else items.replaceAll(step.rows);
  };
  const observe = () => ({
    size: items.size(),
    total: total(),
    activeCount: active.count()(),
    groups: groups
      .snapshot()
      .map((group) => [group.key, group.count, group.value] as [string, number, number])
      .sort((a, b) => (a[0] < b[0] ? -1 : 1)),
  });
  const expected: object[] = [];
  for (let step = 0; step < ops.length; ) {
    // Every seventh position applies three ops as one batch.
    const count = step % 7 === 6 ? Math.min(3, ops.length - step) : 1;
    batch(() => {
      for (let i = 0; i < count; i++) apply(ops[step + i] as CollectionOp);
    });
    step += count;
    const reference = collectionReference(model.values());
    check(step, observe(), reference);
    check(step, [...mirror].sort(), [...model].sort());
    check(step, items.snapshot(), [...model.values()]);
    while (expected.length < step) expected.push(reference);
  }
  return expected;
}

test('A-21..A-30 COL-15: 10,000 random operations match a full recomputation after every commit', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    run(collectionOps(seed, 2000), (step, actual, expected) => {
      if (JSON.stringify(actual) !== JSON.stringify(expected))
        throw new Error(
          `seed ${seed} step ${step}: ${JSON.stringify(actual)} !== ${JSON.stringify(expected)}`,
        );
    });
  }
});

test('conformance: the committed op-log and its expected outputs are current', () => {
  const path = `${import.meta.dir}/../../conformance/collections-v1.json`;
  const ops = collectionOps(20261221, 300);
  const expected = run(ops, (_, actual, reference) => expect(actual).toEqual(reference));
  const file = `${JSON.stringify(
    {
      format: 'delta-collections-conformance',
      version: 1,
      pipeline: {
        key: 'row.id',
        total: 'sum(row.quantity * row.unitPriceMinor) over all rows',
        activeCount: 'count of rows where row.active',
        groups:
          'filter(row.active) -> groupBy(row.department) -> [department, count, sum(quantity * unitPriceMinor)], sorted by department',
      },
      note: 'Ops are applied one at a time, except that the op at each index 6, 13, 20, … starts a batch of up to three ops. expected[i] is the state after op i, or after the whole batch that op i belongs to. Ops are valid in order: insert never repeats a present key, patch never targets an absent one.',
      ops,
      expected,
    },
    null,
    1,
  )}\n`;
  if (process.env.DELTA_WRITE_CONFORMANCE || !existsSync(path)) writeFileSync(path, file);
  expect(readFileSync(path, 'utf8')).toBe(file);
});
