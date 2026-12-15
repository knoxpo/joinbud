/** Debounce a product search, retry a flaky stock check, and share product loads through a cache. */
import assert from 'node:assert/strict';
import { createResourceCache, resource } from '@joinbud/resource';
import { signal } from '@joinbud/signals';

// #region debounce
const query = signal('');
const searches: string[] = [];
const suggestions = resource({
  params: query,
  loader: async ({ params }) => {
    searches.push(params);
    return [`${params} (3 results)`];
  },
  // Wait for a 250 ms pause in typing. This also delays the first load.
  policy: { debounceMs: 250 },
});
suggestions.activate();
query.set('d');
query.set('de');
query.set('desk'); // only 'desk' is searched
// #endregion

// #region retry
let calls = 0;
const stock = resource({
  params: () => 'DESK-01',
  loader: async ({ params, attempt }) => {
    calls++;
    if (attempt < 3) throw new Error('Stock service timed out'); // fails twice
    return { sku: params, available: 12 };
  },
  // Three attempts in total, waiting 100 ms, then 200 ms between them.
  policy: { maxAttempts: 3, retryDelayMs: (failedAttempt) => failedAttempt * 100 },
});
stock.activate();
// #endregion

// #region cache
interface Product {
  id: number;
  name: string;
}
// One cache per application, server request or user: only resources given it share results.
const productCache = createResourceCache<Product>(100);
let requests = 0;

function productResource(id: () => number) {
  return resource({
    params: id,
    loader: async ({ params }) => {
      requests++;
      return { id: params, name: `Product ${params}` };
    },
    policy: { cache: { scope: productCache, key: (id) => `product/${id}`, maxAgeMs: 30_000 } },
  });
}

// Two screens show the same product: one request.
const header = productResource(() => 7);
const sidebar = productResource(() => 7);
header.activate();
sidebar.activate();
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
await wait(400);
assert.deepEqual(searches, ['desk']);
assert.deepEqual(suggestions.value(), ['desk (3 results)']);
suggestions.dispose();

assert.equal(calls, 3);
assert.deepEqual(stock.value(), { sku: 'DESK-01', available: 12 });
assert.equal(stock.status(), 'success');
stock.dispose();

assert.equal(requests, 1);
assert.equal(sidebar.value()?.name, 'Product 7');
// refresh() skips completed cache entries and loads again.
assert.equal((await header.refresh()).status, 'success');
assert.equal(requests, 2);
header.dispose();
sidebar.dispose();
productCache.clear();
