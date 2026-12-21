/** Trace the order of guards and resolvers in a navigation, and see superseded attempts and retired route owners. */
import assert from 'node:assert/strict';
import { createInjector, injectable, onDispose, serviceOf } from '@joinbud/di';
import { createNavigation, createRouteMatcher, defineRoutes } from '@joinbud/router';

// #region trace
// Every policy writes a line, so you can read the order in which they run.
const steps: string[] = [];
const step = (line: string) => {
  steps.push(line);
  return true;
};

const routes = defineRoutes([
  {
    id: 'account',
    path: 'account',
    canActivate: [() => step('account canActivate')],
    canActivateChild: [(ctx) => step(`account canActivateChild for ${ctx.route.route.id}`)],
    resolve: {
      user: () => {
        step('account resolve');
        return 'sam';
      },
    },
    children: [
      {
        id: 'orders',
        path: 'orders',
        canActivate: [() => step('orders canActivate')],
        canDeactivate: [() => step('orders canDeactivate')],
        resolve: {
          orders: (ctx) => {
            step('orders resolve');
            return [`${ctx.parentData.user}-1`]; // parent data is ready
          },
        },
      },
      { id: 'settings', path: 'settings', canActivate: [() => step('settings canActivate')] },
    ],
  },
]);
// #endregion

// #region order
const app = createInjector();
const navigation = createNavigation(createRouteMatcher(routes, { rootId: 'shop' }), {
  injector: app,
});

await navigation.navigate('/account/orders');
// account canActivate, account canActivateChild for orders, orders canActivate,
// account resolve, orders resolve

steps.length = 0;
await navigation.navigate('/account/settings');
// orders canDeactivate, account canActivateChild for settings, settings canActivate
// The account route is kept, so its own guard and resolver do not run again.
// #endregion

// #region supersede
// A report that takes a while to load, and stops when its navigation is abandoned.
const loadReport = (signal: AbortSignal) =>
  new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => resolve('Sales report'), 5_000);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(signal.reason);
    });
  });
const reports = createNavigation(
  createRouteMatcher(
    defineRoutes([
      { id: 'home', path: '' },
      { id: 'report', path: 'report', resolve: { report: (ctx) => loadReport(ctx.abortSignal) } },
    ]),
    { rootId: 'reports' },
  ),
  { injector: app },
);

const slow = reports.navigate('/report'); // still resolving...
const fast = reports.navigate('/'); // ...when the user clicks elsewhere
(await slow).status; // 'superseded': its data is never published
(await fast).status; // 'committed'

// An abort signal you pass in cancels an attempt the same way.
const stop = new AbortController();
const cancelled = reports.navigate('/report', { abortSignal: stop.signal });
stop.abort();
(await cancelled).status; // 'cancelled'
// #endregion

// #region owners
// A service owned by the checkout route: one instance per visit, disposed when you leave.
@injectable()
function createCheckoutDraft() {
  onDispose(() => step('checkout draft disposed'));
  return { coupon: '' };
}
const checkoutDraft = serviceOf(createCheckoutDraft);
const shop = createNavigation(
  createRouteMatcher(
    defineRoutes([
      { id: 'cart', path: 'cart' },
      { id: 'checkout', path: 'checkout', providers: [checkoutDraft] },
    ]),
    { rootId: 'checkout' },
  ),
  { injector: app },
);

const checkout = await shop.navigate('/checkout');
if (checkout.status === 'committed') {
  const [route] = checkout.snapshot.routes.values();
  route.injector.get(checkoutDraft).coupon = 'SPRING';
}
await shop.navigate('/cart'); // commits, then disposes the checkout route's injector
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
try {
  assert.deepEqual(steps, [
    'orders canDeactivate',
    'account canActivateChild for settings',
    'settings canActivate',
    'checkout draft disposed',
  ]);
  steps.length = 0;
  // The full order on a fresh navigation.
  const fresh = createNavigation(createRouteMatcher(routes, { rootId: 'fresh' }), {
    injector: app,
  });
  const result = await fresh.navigate('/account/orders');
  assert.deepEqual(steps, [
    'account canActivate',
    'account canActivateChild for orders',
    'orders canActivate',
    'account resolve',
    'orders resolve',
  ]);
  assert(result.status === 'committed');
  const orders = [...result.snapshot.routes.values()][1];
  assert.deepEqual(orders.data.orders, ['sam-1']);
  fresh.dispose();

  assert.equal((await slow).status, 'superseded');
  assert.equal((await fast).status, 'committed');
  assert.equal(reports.current()?.plan.href, '/');
  assert.equal((await cancelled).status, 'cancelled');
} finally {
  navigation.dispose();
  reports.dispose();
  shop.dispose();
  app.dispose();
}
