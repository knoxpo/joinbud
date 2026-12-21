/** Connect a shop's navigation to browser history, or to an in-memory history in tests and on the server. */
import assert from 'node:assert/strict';
import { createInjector, injectable, serviceOf } from '@joinbud/di';
import {
  createBrowserLocation,
  createMemoryLocation,
  createNavigation,
  createRouteMatcher,
  defineRoutes,
} from '@joinbud/router';

// #region routes
@injectable()
function createCheckoutForm() {
  return { dirty: false };
}
const checkoutForm = serviceOf(createCheckoutForm);
const matcher = createRouteMatcher(
  defineRoutes([
    { id: 'products', path: 'products' },
    { id: 'product', path: 'products/:productId' },
    {
      id: 'checkout',
      path: 'checkout',
      providers: [checkoutForm],
      canDeactivate: [(ctx) => !ctx.injector.get(checkoutForm).dirty],
    },
  ]),
  { rootId: 'shop' },
);
const app = createInjector();
// #endregion

// #region browser
// In the browser: the navigation writes history entries and follows back and forward.
if (typeof window !== 'undefined') {
  const browserHistory = createBrowserLocation(window, 'shop');
  const navigation = createNavigation(matcher, {
    injector: app,
    location: browserHistory,
    onHistoryError: (error) => console.error(error), // history it could not restore
  });
  // Start from the address bar's URL. 'replace' keeps the entry the browser already made.
  await navigation.navigate(browserHistory.current().href, { history: 'replace' });
}
// #endregion

// #region memory
// In tests and on the server: the same adapter contract, kept in memory.
const memoryHistory = createMemoryLocation('/products');
const navigation = createNavigation(matcher, { injector: app, location: memoryHistory });
await navigation.navigate(memoryHistory.current().href);

await navigation.navigate('/products/desk-lamp'); // pushes a second entry
memoryHistory.current(); // { href: '/products/desk-lamp', index: 1, ... }
// #endregion

// #region back
// Going back emits a pop. The navigation hears it and navigates without writing history.
memoryHistory.go(-1);
// ...after it settles, navigation.current() is the /products page again.
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
try {
  await settled();
  assert.equal(navigation.current()?.plan.href, '/products');
  assert.equal(memoryHistory.current().index, 0);

  // Forward again, then into checkout with a dirty form.
  memoryHistory.go(1);
  await settled();
  assert.equal(navigation.current()?.plan.href, '/products/desk-lamp');
  const checkout = await navigation.navigate('/checkout');
  assert(checkout.status === 'committed');
  [...checkout.snapshot.routes.values()][0].injector.get(checkoutForm).dirty = true;
  assert.equal(memoryHistory.current().index, 2);

  // Back is denied by the leave guard: the history entry is restored, the page stays.
  memoryHistory.go(-1);
  await settled();
  assert.equal(navigation.current()?.plan.href, '/checkout');
  assert.equal(memoryHistory.current().href, '/checkout');
  assert.equal(memoryHistory.current().index, 2);
} finally {
  navigation.dispose();
  app.dispose();
}
