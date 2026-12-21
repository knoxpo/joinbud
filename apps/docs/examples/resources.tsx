/** Load a product through a service-owned resource, show it in React, and keep cart state in a store. */
import assert from 'node:assert/strict';
import { createInjector, injectable, onActivate, onDispose, serviceOf } from '@joinbud/di';
import { createHttpClient } from '@joinbud/http';
import { InjectionProvider, useInject, useSignalValue } from '@joinbud/react';
import { action, createResourceCache, resource } from '@joinbud/resource';
import { signal } from '@joinbud/signals';
import { reactiveMap, reactiveSet, store } from '@joinbud/store';
import { renderToString } from 'react-dom/server';

// The example's requests go to this in-memory stand-in for a shop API, so it runs offline.
const requests: string[] = [];
async function shopApi(request: Request) {
  const { pathname } = new URL(request.url);
  requests.push(`${request.method} ${pathname}`);
  if (request.method === 'POST') return Response.json({ orderId: 'A-1001' });
  const id = Number(pathname.split('/').at(-1));
  return Response.json({ id, name: id === 7 ? 'Standing desk' : 'Desk lamp', price: 480 });
}
globalThis.fetch = shopApi as typeof fetch;

// #region http
// One client per application or server request. Nothing is shared globally.
const shop = createHttpClient({
  baseUrl: 'https://shop.example/api/',
  // Pass `fetch` to use another transport; it defaults to the global fetch.
});

interface Product {
  id: number;
  name: string;
  price: number;
}

// Every request supplies a decoder: check the response before trusting it.
function parseProduct(data: unknown): Product {
  const { id, name, price } = (data ?? {}) as Partial<Product>;
  if (typeof id !== 'number' || typeof name !== 'string' || typeof price !== 'number')
    throw new Error('Unexpected product payload');
  return { id, name, price };
}
// #endregion

// #region resource
// The service owns the selected product id and the resource that loads it.
@injectable({ providedIn: 'root' })
export function createProductDetails() {
  const productId = signal(7);
  const cache = createResourceCache<Product>(32); // shared only by resources given this cache
  const product = resource({
    params: productId, // reading a signal here: a new id starts a new load
    loader: ({ params, abortSignal }) =>
      shop.request(`products/${params}`, {
        signal: abortSignal, // a superseded load is aborted
        decode: async (response) => parseProduct(await response.json()),
      }),
    policy: { cache: { scope: cache, key: (id) => `product/${id}`, maxAgeMs: 60_000 } },
  });
  // Nothing loads until the owner is active.
  onActivate(() => {
    product.activate();
    return product.deactivate;
  });
  onDispose(() => {
    product.dispose();
    cache.clear();
  });
  return { productId, product };
}
export const productDetails = serviceOf(createProductDetails);
// #endregion

// #region react react
function ProductSummary() {
  const { product } = useInject(productDetails);
  const status = useSignalValue(product.status);
  const value = useSignalValue(product.value);
  if (!value) return <p>{status === 'error' ? 'Could not load the product' : 'Loading…'}</p>;
  // During a refresh the previous value stays on screen.
  return <p>{`${value.name}, €${value.price}${status === 'refreshing' ? ' (updating)' : ''}`}</p>;
}

export function App() {
  // No provider needed: productDetails is a root service. It starts only after React
  // commits, so a render that React discards never starts a request.
  return <ProductSummary />;
}
// #endregion

// #region ownership plain
// Outside React you own the injector. Resolving a service only stages it...
const app = createInjector();
app.activate();
const resolution = app.beginResolution();
const { productId, product } = resolution.get(productDetails);

// ...and committing runs its onActivate hooks, which starts the first load.
resolution.commit();
// #endregion

// #region store
// A store holds one structured object as immutable snapshots.
interface Cart {
  productIds: readonly number[];
  coupon: string;
}
const cart = store<Cart>({ productIds: [], coupon: '' });
const itemCount = cart.select((state) => state.productIds.length);

// patch publishes the changed keys as one new snapshot.
cart.patch((state) => ({ productIds: [...state.productIds, 7] }));
console.log(itemCount()); // 1
// #endregion

// #region collections
// Normalized records keyed by id. Reading one key tracks only that key.
const productsById = reactiveMap<number, Product>();
const wishlist = reactiveSet<number>();

productsById.set(7, { id: 7, name: 'Standing desk', price: 480 });
wishlist.add(7);
console.log(productsById.get(7)?.name, wishlist.has(7)); // 'Standing desk' true
// #endregion

// #region action
// Writes go through actions. Each call runs exactly once and is never retried.
const checkout = action(async (productIds: readonly number[], { idempotencyKey, abortSignal }) =>
  shop.request('orders', {
    method: 'POST',
    body: JSON.stringify({ productIds }),
    headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {},
    signal: abortSignal,
    decode: async (response) => (await response.json()) as { orderId: string },
  }),
);

// The caller chooses the key, so retrying after a timeout can reuse it.
const order = await checkout(cart.state().productIds, { idempotencyKey: 'cart-7f3a' });
cart.patch({ productIds: [] });
console.log(order.orderId); // 'A-1001'
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
function settled() {
  return new Promise<void>((resolve, reject) => {
    const stop = product.status.subscribe(
      (status) => {
        if (status === 'success') resolve();
        if (status === 'error') reject(product.error());
        if (status === 'success' || status === 'error') queueMicrotask(() => stop());
      },
      { emitInitial: true },
    );
  });
}
try {
  // On the server each request renders with its own injector, which never activates,
  // so nothing is requested.
  const request = createInjector();
  assert.equal(
    renderToString(
      <InjectionProvider injector={request}>
        <App />
      </InjectionProvider>,
    ),
    '<p>Loading…</p>',
  );
  request.dispose();

  await settled();
  assert.deepEqual(product.value(), { id: 7, name: 'Standing desk', price: 480 });
  assert.deepEqual([...requests].sort(), ['GET /api/products/7', 'POST /api/orders']);

  // A new parameter loads a new product; going back is served from the cache.
  productId.set(8);
  await new Promise((resolve) => setTimeout(resolve, 0));
  await settled();
  assert.equal(product.value()?.name, 'Desk lamp');
  productId.set(7);
  await new Promise((resolve) => setTimeout(resolve, 0));
  await settled();
  assert.equal(product.value()?.name, 'Standing desk');
  assert.equal(requests.filter((r) => r === 'GET /api/products/7').length, 1);

  // A discarded resolution never activates the service, so it never loads.
  const abandonedApp = createInjector();
  abandonedApp.activate();
  const abandoned = abandonedApp.beginResolution();
  abandoned.get(productDetails);
  abandoned.discard();
  await Promise.resolve();
  assert.equal(requests.length, 3);
  abandonedApp.dispose();

  assert.equal(itemCount(), 0);
  assert.equal(order.orderId, 'A-1001');
  assert.equal(productsById.get(7)?.name, 'Standing desk');
  assert.equal(wishlist.has(7), true);
  assert.equal(cart.state().coupon, '');
} finally {
  app.dispose();
}
