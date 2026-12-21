/** Use @injectable, @cache and @path in a Joinbud app, and give a component its own providers. */
import assert from 'node:assert/strict';
import { createInjector, inject, injectable, serviceOf, token } from '@joinbud/di';
import { rootInjector, useInject, withProviders } from '@joinbud/react';
import { cache, clearCache } from '@joinbud/resource';
import { path, pathOf } from '@joinbud/router';
import { renderToString } from 'react-dom/server';

// #region services
export const ApiUrl = token<string>('ApiUrl');

// One per application root. Nothing has to list it, and in the browser no provider is needed.
@injectable({ providedIn: 'root' })
export function createClock() {
  return { now: () => 1_700_000_000_000 };
}
export const Clock = serviceOf(createClock);

// Explicit: it exists wherever a provider lists it, one instance per provider.
@injectable()
export function createCart() {
  return { items: [] as string[], base: inject(ApiUrl) };
}
export const Cart = serviceOf(createCart);
// #endregion

// #region cache
let reads = 0;
// Results are kept for a minute, and calls already in flight are shared.
@path('/users/:id')
@cache({ ttl: 60_000 })
export async function loadUser(id: string) {
  reads++;
  return { id };
}
// #endregion

// #region components
function CartSize() {
  return <i>{useInject(Cart).items.length}</i>;
}
// ShopPage owns a cart; every component under it shares that one.
const ShopPage = withProviders([{ provide: ApiUrl, useValue: '/api' }, Cart], function ShopPage() {
  return (
    <p>
      <CartSize />
      <CartSize />
    </p>
  );
});
// Root services need no InjectionProvider in the browser.
function Time() {
  return <b>{useInject(Clock).now()}</b>;
}
// #endregion

await Promise.all([loadUser('7'), loadUser('7')]);
assert.equal(reads, 1); // in-flight calls are shared and results kept for a minute
clearCache(loadUser);
await loadUser('7');
assert.equal(reads, 2);
assert.equal(pathOf(loadUser), '/users/:id');

assert.equal(renderToString(<ShopPage />), '<p><i>0</i><i>0</i></p>');
(globalThis as { window?: unknown }).window = globalThis; // as in the browser
assert.equal(renderToString(<Time />), '<b>1700000000000</b>');
assert.equal(rootInjector().get(Clock).now(), 1_700_000_000_000);

// Outside React, the same descriptors work with any injector.
const injector = createInjector({ providers: [{ provide: ApiUrl, useValue: '/test' }, Cart] });
assert.equal(injector.get(Cart).base, '/test');
