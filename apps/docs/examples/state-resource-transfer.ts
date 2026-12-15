/** Preload a product resource on the server, transfer its value, and seed the browser's resource so it skips the first load. */
import assert from 'node:assert/strict';
import { type ResourceTransferPolicy, resource } from '@joinbud/resource';
import { signal } from '@joinbud/signals';

// #region policy
interface Product {
  id: number;
  name: string;
  costPrice?: number; // private: never sent to the browser
}
// Describes what may cross from server to browser, and how to check it on arrival.
const productTransfer: ResourceTransferPolicy<number, Product> = {
  scope: 'shop/product-page', // your application and owner
  version: '1', // bump when the payload shape changes
  key: (id) => `product/${id}`,
  maxAgeMs: 60_000, // older payloads are refused
  encode: ({ id, name }) => ({ id, name }), // only the public fields
  decode: (payload) => {
    const { id, name } = payload as Product;
    if (typeof id !== 'number' || typeof name !== 'string') throw new Error('Bad product payload');
    return { id, name };
  },
};
// #endregion

// #region server
// On the server: load once with preload(), then export the result.
const serverProduct = resource({
  params: () => 7,
  loader: async ({ params }) => ({ id: params, name: 'Standing desk', costPrice: 210 }),
  transfer: productTransfer,
});
await serverProduct.preload();
const record = serverProduct.transfer(); // undefined unless the load succeeded
const json = JSON.stringify(record); // embed this in the page
// #endregion

// #region browser
// In the browser: seed before activating. A matching, fresh record skips the first load.
let browserLoads = 0;
const productId = signal(7);
const browserProduct = resource({
  params: productId,
  loader: async ({ params }) => {
    browserLoads++;
    return { id: params, name: 'Standing desk' };
  },
  transfer: productTransfer,
});
const accepted = browserProduct.seed(JSON.parse(json)); // false if scope, version, key or age differ
browserProduct.activate(); // no request: the seeded value is current
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
assert.ok(record);
assert.deepEqual(record.payload, { id: 7, name: 'Standing desk' });
assert.equal(accepted, true);
assert.equal(browserProduct.status(), 'success');
await new Promise((resolve) => setTimeout(resolve, 0));
assert.equal(browserLoads, 0);
assert.deepEqual(browserProduct.value(), { id: 7, name: 'Standing desk' });
productId.set(8);
await new Promise((resolve) => setTimeout(resolve, 0));
assert.equal(browserLoads, 1);
// A record for another version is refused.
const other = resource({
  params: () => 7,
  loader: async () => ({ id: 7, name: 'x' }),
  transfer: productTransfer,
});
assert.equal(other.seed({ ...record, version: '2' }), false);
browserProduct.dispose();
serverProduct.dispose();
other.dispose();
