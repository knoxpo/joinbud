/** Move a shop's cart from module state into a per-injector service, so a server can render it once per request without leaks. */
import assert from 'node:assert/strict';
import { createInjector, inject, injectable, onActivate, serviceOf, token } from '@joinbud/di';
import { InjectionProvider, useInject, useSignalValue } from '@joinbud/react';
import { effect, signal } from '@joinbud/signals';
import { createRequestScope } from '@joinbud/ssr/server';
import { renderToString } from 'react-dom/server';

// #region leak
// Module state: one array per process. In the browser that is one per tab.
// On a server, every request and every user shares it.
const sharedCart: string[] = [];

function addToSharedCart(productId: string) {
  sharedCart.push(productId);
}
// #endregion

// #region scoped
// The signed-in user, provided by whoever creates the root injector.
const CurrentUser = token<string>('CurrentUser');

// One cart per root injector: one per browser tab, one per server request.
@injectable({ providedIn: 'root' })
function createCart() {
  return { owner: inject(CurrentUser), items: signal<string[]>([]) };
}
const cart = serviceOf(createCart);
// #endregion

// #region browser-only
// Browser APIs and effects go in onActivate. A server request's injector is
// never activated, so none of this runs there.
@injectable({ providedIn: 'root' })
function createSavedCart() {
  const items = signal<string[]>([]);
  onActivate(() => {
    items.set(JSON.parse(localStorage.getItem('cart') ?? '[]'));
  });
  // An effect created in the factory also waits for activation.
  effect(() => {
    localStorage.setItem('cart', JSON.stringify(items()));
  });
  return { items };
}
const savedCart = serviceOf(createSavedCart);
// #endregion

// #region render
function CartBadge() {
  const { owner, items } = useInject(cart);
  const count = useSignalValue(items).length;
  return <p>{`${owner}: ${count} items`}</p>;
}

// A server request: its own root injector, provided to React from outside.
function renderCart(request: Request, user: string) {
  const scope = createRequestScope(request.signal, [{ provide: CurrentUser, useValue: user }]);
  scope.injector.get(cart).items.set(['desk-lamp']); // e.g. loaded from the database
  return renderToString(
    <InjectionProvider injector={scope.injector}>
      <CartBadge />
    </InjectionProvider>,
  );
}
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
addToSharedCart('desk-lamp'); // "request" from Ada
addToSharedCart('oak-desk'); // "request" from Grace
assert.equal(sharedCart.length, 2, 'both users see both items');

const request = new Request('https://shop.example.test/cart');
assert.equal(renderCart(request, 'Ada'), '<p>Ada: 1 items</p>');
assert.equal(renderCart(request, 'Grace'), '<p>Grace: 1 items</p>');

// Bun has no localStorage: resolving and rendering on the server never touches it.
assert.equal(typeof localStorage, 'undefined');
const server = createRequestScope(new AbortController().signal);
assert.equal(server.injector.get(savedCart).items().length, 0);
await new Promise((resolve) => setTimeout(resolve, 0));
await server.close();

// In the browser, the same service restores and saves the cart once activated.
const store = new Map<string, string>([['cart', '["oak-desk"]']]);
Object.assign(globalThis, {
  localStorage: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
  },
});
const browser = createInjector();
const saved = browser.get(savedCart);
browser.activate();
assert.deepEqual(saved.items(), ['oak-desk']);
saved.items.set(['oak-desk', 'desk-lamp']);
await new Promise((resolve) => setTimeout(resolve, 0));
assert.equal(store.get('cart'), '["oak-desk","desk-lamp"]');
browser.dispose();
