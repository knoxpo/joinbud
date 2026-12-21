// docs/delta/collections.md: transactions.
import assert from 'node:assert/strict';
import { collection } from '@joinbud/delta/collections';
import { transaction } from '@joinbud/delta/transaction';

const stock = collection({
  key: (row: { sku: string; onHand: number }) => row.sku,
  initial: [{ sku: 'BOLT', onHand: 5 }],
});
const total = stock.sum((row) => row.onHand);
const seen: number[] = [];
total.subscribe((value) => seen.push(value));

assert.throws(() =>
  transaction(() => {
    stock.patch('BOLT', { onHand: 3 });
    assert.equal(total(), 3); // reads inside see the staged write
    stock.insert({ sku: 'BOLT', onHand: 1 }); // duplicate key: everything above is undone
  }),
);
assert.equal(total(), 5);
assert.deepEqual(seen, []); // nobody saw the staged value
