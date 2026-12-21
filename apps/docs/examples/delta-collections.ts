/** Filter, group, sort, join and watch a keyed JoinBud Delta collection, maintained row by row. */
import assert from 'node:assert/strict';
import { collection, joinKey } from '@joinbud/delta/collections';

// #region collection
interface Item {
  id: string;
  department: string;
  quantity: number;
  priceMinor: number;
  active: boolean;
}
const amount = (item: Item) => item.quantity * item.priceMinor;

const items = collection({
  key: (item: Item) => item.id,
  initial: [
    { id: 'A', department: 'fabric', quantity: 2, priceMinor: 500, active: true },
    { id: 'B', department: 'trim', quantity: 1, priceMinor: 900, active: false },
    { id: 'C', department: 'fabric', quantity: 4, priceMinor: 300, active: true },
  ],
  // A selector that reads a signal is an error instead of a silently stale result.
  strict: true,
});
// #endregion

// #region operators
const active = items.filter((item) => item.active);
const byDepartment = active.groupBy((item) => item.department).sum(amount);
const names = items.map((item) => item.id.toLowerCase());
const largest = items.sortBy((a, b) => amount(b) - amount(a)).limit(2);
const cheapest = items.min((item) => item.priceMinor);
const departmentsUsed = items.distinct((item) => item.department);
// #endregion

// #region joins
interface Department {
  id: string;
  name: string;
  floor: number;
}
const departments = collection({
  key: (row: Department) => row.id,
  initial: [{ id: 'D1', name: 'fabric', floor: 1 }],
});
// One row per matching pair; `leftJoin` keeps items without a department too.
const placed = items.leftJoin(
  departments,
  (item) => item.department,
  (row) => row.name,
);
console.log(placed.get(joinKey('A', 'D1'))?.right?.floor); // 1
console.log(placed.get(joinKey('B'))?.right); // undefined: no 'trim' department
// #endregion

// #region changes
// Net changes per key, once per batch: what a sync layer or an audit log listens to.
const seen: string[] = [];
byDepartment.subscribeDelta((set) => {
  for (const change of set.changes) seen.push(`${change.type} ${change.key}`);
});
items.patch('B', { active: true }); // 'trim' enters the active groups
items.patch('C', { quantity: 5 }); // only 'fabric' changes
// #endregion

assert.deepEqual(byDepartment.snapshot(), [
  { key: 'fabric', count: 2, value: 2500 },
  { key: 'trim', count: 1, value: 900 },
]);
assert.deepEqual(seen, ['insert trim', 'update fabric']);
assert.deepEqual(names.snapshot(), ['a', 'b', 'c']);
assert.deepEqual(
  largest.snapshot().map((item) => item.id),
  ['C', 'A'],
);
assert.equal(cheapest(), 300);
assert.equal(departmentsUsed.size(), 2);

// #region writes
// Every write names the row by key. Rows are immutable: write through the collection.
const tasks = collection({ key: (task: { id: number; title: string; done: boolean }) => task.id });
tasks.insert({ id: 1, title: 'Draft', done: false }); // inserting an existing key throws
tasks.upsert({ id: 2, title: 'Review', done: false }); // insert or replace
tasks.patch(1, { done: true }); // shallow merge into an existing row
tasks.replace(2, { id: 2, title: 'Review again', done: false }); // the whole row, same key
tasks.remove(2); // true: it existed
tasks.replaceAll([
  { id: 1, title: 'Draft', done: true }, // unchanged rows are not reported as changes
  { id: 3, title: 'Ship', done: false },
]); // every row is checked before any is applied
// #endregion

// #region reads
const first = tasks.get(1); // the row now, untracked: for event handlers
const shipRow = tasks.row(3); // a signal of one row, undefined while absent
const shipDone = tasks.field(3, 'done'); // a signal of one property of one row
const all = tasks.snapshot(); // every row; the same array until something changes
// For long lists: a callback per row, with no signal created for it.
let shipChanges = 0;
const stopRow = tasks.subscribeRow(3, () => shipChanges++);
tasks.patch(3, { done: true });
stopRow();
// #endregion

// #region failures
// A selector that throws fails its view, not the write; the view keeps its last good rows.
const pricedTasks = collection({
  key: (row: { id: string; price: number }) => row.id,
  initial: [{ id: 'a', price: 2 }],
});
const checked = pricedTasks.map((row) => {
  if (row.price < 0) throw new RangeError(`negative price on ${row.id}`);
  return row.price;
});
checked.snapshot(); // build the view
pricedTasks.upsert({ id: 'b', price: -1 }); // the write succeeds
let viewFailure: unknown;
try {
  checked.snapshot(); // reading the view throws
} catch (error) {
  viewFailure = error;
}
pricedTasks.patch('b', { price: 1 }); // the next change recomputes it
// #endregion

assert.equal(first?.done, true);
assert.equal(shipRow()?.done, true);
assert.equal(shipDone(), true);
assert.deepEqual(
  all.map((task) => task.id),
  [1, 3],
);
assert.equal(shipChanges, 1);
assert(viewFailure instanceof RangeError);
assert.deepEqual(checked.snapshot(), [2, 1]);
