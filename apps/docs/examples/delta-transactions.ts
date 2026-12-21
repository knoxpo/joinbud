/** All-or-nothing writes across JoinBud Delta collections with the experimental transaction. */
import assert from 'node:assert/strict';
import { collection } from '@joinbud/delta/collections';
import { transaction } from '@joinbud/delta/transaction';

// #region transaction
const stock = collection({
  key: (row: { sku: string; onHand: number }) => row.sku,
  initial: [{ sku: 'BOLT', onHand: 5 }],
});
const orders = collection({ key: (row: { id: string; sku: string }) => row.id });
const onHand = stock.sum((row) => row.onHand);

function place(id: string, sku: string) {
  transaction(() => {
    const row = stock.get(sku);
    if (!row || row.onHand === 0) throw new Error(`${sku} is out of stock`);
    stock.patch(sku, { onHand: row.onHand - 1 });
    orders.insert({ id, sku }); // a duplicate id throws, and the patch above is undone
  });
}

place('O1', 'BOLT');
try {
  place('O1', 'BOLT');
} catch (error) {
  console.log((error as Error).message); // Duplicate key O1; stock is unchanged
}
// #endregion

assert.equal(onHand(), 4);
assert.equal(orders.size(), 1);
