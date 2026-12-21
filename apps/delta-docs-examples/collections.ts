// docs/delta/collections.md.
import assert from 'node:assert/strict';
import { collection, joinKey } from '@joinbud/delta/collections';

interface Item {
  id: string;
  department: string;
  quantity: number;
  priceMinor: number;
  active: boolean;
}
interface Department {
  id: string;
  name: string;
  floor: number;
}
const amount = (item: Item) => item.quantity * item.priceMinor;

const items = collection({
  key: (item: Item) => item.id,
  initial: [
    { id: 'A', department: 'fabric', quantity: 2, priceMinor: 500, active: true },
    { id: 'B', department: 'trim', quantity: 1, priceMinor: 900, active: false },
    { id: 'C', department: 'fabric', quantity: 4, priceMinor: 300, active: true },
  ],
});
const departments = collection({
  key: (row: Department) => row.id,
  initial: [{ id: 'D1', name: 'fabric', floor: 1 }],
});

const active = items.filter((item) => item.active);
const byDepartment = active.groupBy((item) => item.department).sum(amount);
const largest = items.sortBy((a, b) => amount(b) - amount(a)).limit(2);
const cheapest = items.min((item) => item.priceMinor);
const placed = items.leftJoin(
  departments,
  (item) => item.department,
  (row) => row.name,
);

assert.deepEqual(byDepartment.snapshot(), [{ key: 'fabric', count: 2, value: 2200 }]);
assert.deepEqual(
  largest.snapshot().map((item) => item.id),
  ['C', 'A'],
);
assert.equal(cheapest(), 300);
assert.equal(placed.get(joinKey('B'))?.right, undefined);

// Every derived view follows writes to the source, row by row.
const changes: string[] = [];
byDepartment.subscribeDelta((set) => changes.push(...set.changes.map((c) => `${c.type} ${c.key}`)));
items.patch('B', { active: true });
items.patch('C', { quantity: 5 });
assert.deepEqual(changes, ['insert trim', 'update fabric']);
assert.equal(placed.get(joinKey('A', 'D1'))?.right?.floor, 1);
