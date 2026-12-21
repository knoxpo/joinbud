import { expect, test } from 'bun:test';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { batch } from '../index';
import { applyOp, type CollectionOp, collectionOps, type LineItem, random } from '../testing';
import { collection, joinKey } from './index';

const item = (
  id: string,
  quantity: number,
  unitPriceMinor: number,
  extra: Partial<LineItem> = {},
) => ({ id, quantity, unitPriceMinor, department: 'fabric', active: true, ...extra }) as LineItem;
const lines = (initial: LineItem[] = []) => collection({ key: (row: LineItem) => row.id, initial });
const ids = (rows: readonly LineItem[]) => rows.map((row) => row.id).join(' ');
const byPrice = (left: LineItem, right: LineItem) => left.unitPriceMinor - right.unitPriceMinor;

test('A-31 COL-09: a sorted view keeps a total order, ties broken by key', () => {
  const items = lines([item('b', 1, 300), item('a', 1, 300), item('c', 1, 100), item('d', 1, 200)]);
  const sorted = items.sortBy(byPrice);
  expect(ids(sorted.snapshot())).toBe('c d a b');
  const first = sorted.snapshot();
  items.patch('a', { quantity: 9 });
  // A change that does not move the row still gives a new snapshot with the new row.
  expect(sorted.snapshot()).not.toBe(first);
  expect(sorted.get('a')?.quantity).toBe(9);
  expect(ids(sorted.snapshot())).toBe('c d a b');
  items.patch('c', { unitPriceMinor: 300 });
  expect(ids(sorted.snapshot())).toBe('d a b c');
  items.insert(item('e', 1, 250));
  items.remove('a');
  expect(ids(sorted.snapshot())).toBe('d e b c');
  items.replaceAll([item('z', 1, 5), item('y', 1, 5), item(String(1), 1, 5)]);
  expect(ids(sorted.snapshot())).toBe('1 y z');
  // Number keys sort before string keys, then naturally.
  const mixed = collection({
    key: (row: { id: string | number }) => row.id,
    initial: [{ id: 'x' }, { id: 10 }, { id: 2 }],
  });
  expect(
    mixed
      .sortBy(() => 0)
      .snapshot()
      .map((row) => row.id),
  ).toEqual([2, 10, 'x']);
});

test('A-36 COL-12: a window follows rows across its boundaries', () => {
  const items = lines([item('a', 1, 100), item('b', 1, 200), item('c', 1, 300), item('d', 1, 400)]);
  const page = items.sortBy(byPrice).limit(2, 1);
  const seen: string[] = [];
  page.subscribeDelta((set) =>
    seen.push(set.changes.map((change) => `${change.type} ${change.key}`).join(', ')),
  );
  expect(ids(page.snapshot())).toBe('b c');
  items.patch('d', { quantity: 5 });
  expect(seen).toEqual([]);
  items.insert(item('0', 1, 50));
  expect(ids(page.snapshot())).toBe('a b');
  items.patch('a', { unitPriceMinor: 250 });
  expect(ids(page.snapshot())).toBe('b a');
  items.remove('0');
  expect(ids(page.snapshot())).toBe('a c');
  items.patch('c', { quantity: 7 });
  expect(seen).toEqual(['remove c, insert a', 'update a', 'remove b, insert c', 'update c']);
  expect(page.size()).toBe(2);
  expect(items.sortBy(byPrice).limit(0).size()).toBe(0);
  expect(items.sortBy(byPrice).limit(10, 3).size()).toBe(1);
  expect(items.sortBy(byPrice).limit(10, 4).size()).toBe(0);
  expect(() => items.limit(2).size()).toThrow('sortBy first');
  expect(() => items.sortBy(byPrice).limit(-1)).toThrow(RangeError);
});

test('A-32 COL-07: min and max survive removal of the extreme and duplicates', () => {
  const items = lines();
  const min = items.min((row) => row.quantity);
  const max = items.max((row) => row.quantity);
  const last = items.max((row) => row.department);
  expect([min(), max(), last()]).toEqual([null, null, null]);
  items.insert(item('a', 5, 1));
  items.insert(item('b', 2, 1, { department: 'trim' }));
  items.insert(item('c', 2, 1));
  items.insert(item('d', 9, 1));
  expect([min(), max(), last()]).toEqual([2, 9, 'trim']);
  let scans = 0;
  const counted = items.min((row) => {
    scans++;
    return row.quantity;
  });
  expect(counted()).toBe(2);
  scans = 0;
  // One of two equal minima leaves: no rescan.
  items.remove('b');
  expect([counted(), scans, last()]).toEqual([2, 1, 'fabric']);
  // The last one leaves: every remaining row is rescanned.
  items.remove('c');
  expect([counted(), scans]).toEqual([5, 4]);
  items.patch('d', { quantity: 1 });
  items.patch('a', { quantity: 1 });
  expect([min(), max()]).toEqual([1, 1]);
  items.clear();
  expect([min(), max()]).toEqual([null, null]);
});

test('A-33 COL-10: distinct counts the rows behind each value', () => {
  const items = lines([item('a', 1, 1), item('b', 1, 1), item('c', 1, 1, { department: 'trim' })]);
  const departments = items.distinct((row) => row.department);
  expect(departments.snapshot().map((group) => [group.key, group.count])).toEqual([
    ['fabric', 2],
    ['trim', 1],
  ]);
  const seen: string[] = [];
  departments.subscribeDelta((set) =>
    seen.push(...set.changes.map((change) => `${change.type} ${change.key}`)),
  );
  items.remove('a');
  items.remove('b');
  items.patch('c', { department: 'dye' });
  expect(seen).toEqual(['update fabric', 'remove fabric', 'remove trim', 'insert dye']);
  expect(departments.size()).toBe(1);
});

interface Department {
  id: string;
  name: string;
  floor: number;
}

test('A-34 A-35 COL-11: joins keep multiplicity and left-join placeholders come and go', () => {
  const items = lines([item('a', 1, 1), item('b', 1, 1, { department: 'trim' })]);
  const departments = collection({
    key: (row: Department) => row.id,
    initial: [{ id: 'D1', name: 'fabric', floor: 1 }],
  });
  const inner = items.join(
    departments,
    (row) => row.department,
    (row) => row.name,
  );
  const left = items.leftJoin(
    departments,
    (row) => row.department,
    (row) => row.name,
  );
  const keys = (view: typeof inner) =>
    [...view.snapshot()]
      .map((pair) => `${pair.left.id}:${pair.right?.id ?? '-'}`)
      .sort()
      .join(' ');
  expect(keys(inner)).toBe('a:D1');
  expect(keys(left)).toBe('a:D1 b:-');
  expect(left.get(joinKey('b'))).toEqual({ left: items.get('b') as LineItem, right: undefined });
  expect(inner.get(joinKey('a', 'D1'))?.right?.floor).toBe(1);

  const seen: string[] = [];
  left.subscribeDelta((set) =>
    seen.push(set.changes.map((change) => `${change.type} ${change.key}`).join(', ')),
  );
  // A first match replaces the placeholder; a second match multiplies.
  departments.insert({ id: 'D2', name: 'trim', floor: 2 });
  departments.insert({ id: 'D3', name: 'trim', floor: 3 });
  expect(keys(left)).toBe('a:D1 b:D2 b:D3');
  items.insert(item('c', 1, 1, { department: 'trim' }));
  expect(keys(inner)).toBe('a:D1 b:D2 b:D3 c:D2 c:D3');
  // The last match leaving restores the placeholder.
  departments.remove('D2');
  departments.remove('D3');
  expect(keys(left)).toBe('a:D1 b:- c:-');
  expect(keys(inner)).toBe('a:D1');
  // Changing a join value on either side moves the pair.
  items.patch('a', { department: 'nowhere' });
  departments.patch('D1', { name: 'nowhere' });
  departments.patch('D1', { floor: 9 });
  expect(left.get(joinKey('a', 'D1'))?.right?.floor).toBe(9);
  items.remove('a');
  expect(keys(left)).toBe('b:- c:-');
  expect(seen).toEqual([
    'remove ["b"], insert ["b","D2"]',
    'insert ["b","D3"]',
    'insert ["c","D2"], insert ["c","D3"]',
    'remove ["b","D2"], remove ["c","D2"]',
    'remove ["b","D3"], insert ["b"], remove ["c","D3"], insert ["c"]',
    'remove ["a","D1"], insert ["a"]',
    'remove ["a"], insert ["a","D1"]',
    'update ["a","D1"]',
    'remove ["a","D1"]',
  ]);
  expect(() =>
    items.join(
      {} as never,
      (row) => row.id,
      () => '',
    ),
  ).toThrow('Delta collection');
});

test('COL-05 float mode: close to a fresh reduce, rebased so drift stays bounded', () => {
  const items = lines();
  const total = items.sumFloat((row) => row.quantity * 0.1);
  const byDepartment = items.groupBy((row) => row.department).sumFloat((row) => row.quantity * 0.1);
  const rnd = random(7);
  const model = new Map<string, LineItem>();
  // More changes than one rebase interval.
  for (let step = 0; step < 70_000; step++) {
    const row = item(`K${rnd(50)}`, rnd(1000), 1);
    model.set(row.id, row);
    items.upsert(row);
  }
  const fresh = [...model.values()].reduce((sum, row) => sum + row.quantity * 0.1, 0);
  expect(Math.abs(total() - fresh)).toBeLessThan(1e-6);
  expect(Math.abs((byDepartment.get('fabric')?.value ?? 0) - fresh)).toBeLessThan(1e-6);
  items.clear();
  expect(total()).toBe(0);
});

/** One step of the two-collection op-log: an item op and, sometimes, a department op. */
interface Step {
  item: CollectionOp;
  department?: { op: 'upsert'; row: Department } | { op: 'remove'; key: string };
}

function steps(seed: number, length: number): Step[] {
  const rnd = random(seed * 1000);
  const names = ['fabric', 'trim', 'thread', 'dye', 'none'];
  return collectionOps(seed, length).map((op) => {
    if (rnd(3) !== 0) return { item: op };
    const id = `D${rnd(8)}`;
    return rnd(4) === 0
      ? { item: op, department: { op: 'remove', key: id } }
      : {
          item: op,
          department: {
            op: 'upsert',
            row: { id, name: names[rnd(names.length)] as string, floor: rnd(5) },
          },
        };
  });
}

const descending = (left: LineItem, right: LineItem) => right.unitPriceMinor - left.unitPriceMinor;

// Applies each step as one batch and compares every maintained view with a recomputation
// from plain maps. Returns what was expected after each step.
function replay(log: Step[], fail: (message: string) => Error) {
  const items = lines();
  const departments = collection({ key: (row: Department) => row.id });
  const sorted = items.sortBy(descending);
  const page = sorted.limit(5, 2);
  const cheapest = items
    .filter((row) => row.active)
    .sortBy(byPrice)
    .limit(1);
  const min = items.min((row) => row.quantity);
  const max = items.max((row) => row.department);
  const distinct = items.distinct((row) => row.department);
  const inner = items.join(
    departments,
    (row) => row.department,
    (row) => row.name,
  );
  const left = items.leftJoin(
    departments,
    (row) => row.department,
    (row) => row.name,
  );
  const model = new Map<string, LineItem>();
  const rooms = new Map<string, Department>();
  const pairs = (view: typeof inner) =>
    [...view.snapshot()]
      .map((pair) => `${pair.left.id}:${pair.right?.id ?? '-'}:${pair.right?.floor ?? ''}`)
      .sort();
  const expectations: object[] = [];
  log.forEach((step, index) => {
    batch(() => {
      const op = step.item;
      applyOp(model, op);
      if (op.op === 'insert') items.insert(op.row);
      else if (op.op === 'upsert') items.upsert(op.row);
      else if (op.op === 'patch') items.patch(op.key, op.changes);
      else if (op.op === 'remove') items.remove(op.key);
      else if (op.op === 'clear') items.clear();
      else items.replaceAll(op.rows);
      const change = step.department;
      if (change?.op === 'remove') {
        rooms.delete(change.key);
        departments.remove(change.key);
      } else if (change) {
        rooms.set(change.row.id, change.row);
        departments.upsert(change.row);
      }
    });
    const rows = [...model.values()];
    const byId = (a: LineItem, b: LineItem) => (a.id < b.id ? -1 : 1);
    const expectSorted = rows.toSorted((a, b) => descending(a, b) || byId(a, b));
    const active = rows.filter((row) => row.active).toSorted((a, b) => byPrice(a, b) || byId(a, b));
    const counts = new Map<string, number>();
    for (const row of rows) counts.set(row.department, (counts.get(row.department) ?? 0) + 1);
    const expectInner: string[] = [];
    const unmatched: string[] = [];
    for (const row of rows) {
      const matches = [...rooms.values()].filter((room) => room.name === row.department);
      for (const room of matches) expectInner.push(`${row.id}:${room.id}:${room.floor}`);
      if (!matches.length) unmatched.push(`${row.id}:-:`);
    }
    const actual = {
      sorted: ids(sorted.snapshot()),
      page: ids(page.snapshot()),
      cheapest: ids(cheapest.snapshot()),
      min: min(),
      max: max(),
      distinct: distinct
        .snapshot()
        .map((group) => `${group.key}=${group.count}`)
        .sort(),
      inner: pairs(inner),
      left: pairs(left),
    };
    const expected = {
      sorted: ids(expectSorted),
      page: ids(expectSorted.slice(2, 7)),
      cheapest: ids(active.slice(0, 1)),
      min: rows.length ? Math.min(...rows.map((row) => row.quantity)) : null,
      max: rows.length
        ? (rows
            .map((row) => row.department)
            .sort()
            .at(-1) as string)
        : null,
      distinct: [...counts].map(([key, count]) => `${key}=${count}`).sort(),
      inner: expectInner.sort(),
      left: [...expectInner, ...unmatched].sort(),
    };
    if (JSON.stringify(actual) !== JSON.stringify(expected))
      throw fail(`step ${index}: ${JSON.stringify(actual)} !== ${JSON.stringify(expected)}`);
    expectations.push(expected);
  });
  return expectations;
}

test('A-31..A-36 COL-07/09-12: 10,000 random operations on two collections match a full recomputation', () => {
  for (const seed of [11, 12, 13, 14, 15])
    replay(steps(seed, 2000), (message) => new Error(`seed ${seed} ${message}`));
});

test('conformance: the committed ordered and join op-log is current', () => {
  const path = `${import.meta.dir}/../../conformance/ordered-joins-v1.json`;
  const log = steps(20261221, 120);
  const expected = replay(log, (message) => new Error(message));
  const file = `${JSON.stringify(
    {
      format: 'delta-ordered-joins-conformance',
      version: 1,
      pipeline: {
        items: 'keyed by row.id',
        departments: 'keyed by row.id',
        sorted:
          'item ids ordered by unitPriceMinor descending, ties by id ascending, space separated',
        page: 'sorted, offset 2, limit 5',
        cheapest: 'first id of: active items ordered by unitPriceMinor ascending, ties by id',
        min: 'smallest item quantity, null when there are no items',
        max: 'largest item department (string order), null when there are no items',
        distinct: 'department=count per distinct item department, sorted',
        inner:
          'itemId:departmentId:floor per pair with item.department === department.name, sorted',
        left: 'inner, plus itemId:-: for each item without a match, sorted',
      },
      note: 'Each step applies its item op then its department op as one batch; expected[i] is the state after steps[0..i].',
      steps: log,
      expected,
    },
    null,
    1,
  )}\n`;
  if (process.env.DELTA_WRITE_CONFORMANCE || !existsSync(path)) writeFileSync(path, file);
  expect(readFileSync(path, 'utf8')).toBe(file);
});
