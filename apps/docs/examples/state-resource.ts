/** Create a product list resource whose parameters come from signals, and read its value, status and error. */
import assert from 'node:assert/strict';
import { resource } from '@joinbud/resource';
import { createReactiveScope, signal } from '@joinbud/signals';

// #region create
interface Product {
  id: number;
  name: string;
}
// Stands in for your API. It receives the abort signal so it can stop early.
async function listProducts(category: string, page: number, abortSignal: AbortSignal) {
  abortSignal.throwIfAborted();
  return [{ id: page, name: `${category} item ${page}` }] satisfies Product[];
}

const category = signal('desks');
const page = signal(1);
const owner = createReactiveScope();

const products = resource({
  // Synchronous. The signals read here decide when a new load starts.
  params: () => ({ category: category(), page: page() }),
  // Receives the params captured for this run, an abort signal and the attempt number.
  loader: ({ params, abortSignal }) => listProducts(params.category, params.page, abortSignal),
  owner, // the resource loads while this scope is active
});

owner.activate(); // starts the first load
// #endregion

// #region read
// Every part of a resource is a signal. Read them together when you render.
function describe() {
  const list = products.value(); // last successful value, or undefined
  switch (products.status()) {
    case 'idle':
    case 'loading':
      return 'Loading products…';
    case 'error':
      return list ? `${list.length} products (could not refresh)` : 'Could not load products';
    default:
      return `${list?.length ?? 0} products`;
  }
}
// #endregion

// Hidden check: wait for the first load before changing a parameter.
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
await settle();
assert.deepEqual(products.value(), [{ id: 1, name: 'desks item 1' }]);
assert.equal(describe(), '1 products');

// #region refetch
// Change a parameter signal and the resource loads again by itself.
// The previous list stays in `value()` while the status is 'refreshing'.
page.set(2);
console.log(products.status()); // 'refreshing'
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
assert.equal(products.value()?.[0].id, 1);
await settle();
assert.equal(products.status(), 'success');
assert.deepEqual(products.value(), [{ id: 2, name: 'desks item 2' }]);
assert.equal(describe(), '1 products');
category.set('lamps');
assert.equal(products.status(), 'refreshing');
assert.equal(describe(), '1 products');
await settle();
assert.equal(products.value()?.[0].name, 'lamps item 2');
owner.dispose();
assert.throws(() => products.preload(), /disposed/);
