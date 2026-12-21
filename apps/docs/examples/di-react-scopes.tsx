/** Give a component its own providers with withProviders, use root services with no provider, and read a missing-provider error. */
import assert from 'node:assert/strict';
import { injectable, serviceOf } from '@joinbud/di';
import { useInject, withProviders } from '@joinbud/react';
import { renderToString } from 'react-dom/server';

// #region scoped
// An explicit service: it exists wherever a provider lists it.
@injectable()
function createCart() {
  return { items: ['Keyboard'] };
}
const Cart = serviceOf(createCart);

function CartBadge() {
  return <span>{useInject(Cart).items.length}</span>;
}

// ShopPage owns one cart. Every component rendered inside it, at any depth, shares it;
// a second ShopPage gets its own. The cart is disposed when ShopPage unmounts.
export const ShopPage = withProviders([Cart], function ShopPage() {
  return (
    <header>
      <CartBadge />
      <CartBadge />
    </header>
  );
});
// #endregion

// #region root
// providedIn: 'root' needs no registration. In the browser it needs no InjectionProvider
// either: with none above it, useInject uses one application root, created on first use.
@injectable({ providedIn: 'root' })
function createClock() {
  return { now: () => 1_700_000_000_000 };
}
const Clock = serviceOf(createClock);

export function Footer() {
  return <small>{useInject(Clock).now()}</small>;
}
// #endregion

// #region missing
// Rendering CartBadge outside ShopPage throws, naming the component that asked:
//
//   Missing provider: Cart, requested by <CartBadge>. To fix it, list it in the providers
//   of this injector or an ancestor, or give it providedIn: 'root'.
// #endregion

assert.equal(renderToString(<ShopPage />), '<header><span>1</span><span>1</span></header>');
// Server rendering without a provider refuses to share one root between requests.
assert.throws(
  () => renderToString(<Footer />),
  /needs an InjectionProvider during server rendering/,
);
(globalThis as { window?: unknown }).window = globalThis; // as in the browser
assert.equal(renderToString(<Footer />), '<small>1700000000000</small>');
assert.throws(
  () => renderToString(<CartBadge />),
  /Missing provider: Cart, requested by <CartBadge>\. To fix it, list it in the providers/,
);
