/** Keep products by id in a reactive map and a wishlist in a reactive set, with fine-grained tracking. */
import assert from 'node:assert/strict';
import { reactiveMap, reactiveSet } from '@joinbud/store';

// #region map
interface Product {
  id: number;
  name: string;
  price: number;
}
const products = reactiveMap<number, Product>([[7, { id: 7, name: 'Standing desk', price: 480 }]]);

products.set(8, { id: 8, name: 'Desk lamp', price: 65 });
// Replace a value to change it; values are not watched for mutation.
products.set(7, { id: 7, name: 'Standing desk', price: 450 });

console.log(products.get(7)?.price); // 450
console.log(products.keys()); // [7, 8]
console.log(products.size()); // 2
// #endregion

// #region tracking
const catalogue = reactiveMap<string, number>([
  ['DESK-01', 480],
  ['LAMP-02', 65],
]);
const reads: string[] = [];

// Each subscription tracks only what it reads.
catalogue.keys.subscribe(() => reads.push('keys'));
catalogue.entries.subscribe(() => reads.push('entries'));

// Changing a value keeps the key list: only `entries` notifies.
catalogue.set('LAMP-02', 59);
console.log(reads); // ['entries']
// #endregion

// #region set
const wishlist = reactiveSet<number>([7]);

wishlist.add(8);
wishlist.add(7); // already present: nothing changes
wishlist.delete(7);
console.log(wishlist.values(), wishlist.has(8)); // [8] true
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
assert.equal(products.get(7)?.price, 450);
assert.deepEqual(products.keys(), [7, 8]);
assert.equal(products.size(), 2);
assert.equal(products.has(9), false);
assert.equal(products.delete(8), true);
assert.equal(products.get(8), undefined);

assert.deepEqual(reads, ['entries']);
catalogue.delete('DESK-01');
assert.deepEqual(reads, ['entries', 'keys', 'entries']);

assert.deepEqual(wishlist.values(), [8]);
assert.equal(wishlist.has(7), false);
wishlist.clear();
assert.equal(wishlist.size(), 0);
