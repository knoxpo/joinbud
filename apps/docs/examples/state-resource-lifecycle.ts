/** Follow a user profile resource through its statuses, cancel its work, and own it from a service. */
import assert from 'node:assert/strict';
import { createInjector, injectable, onActivate, onDispose, serviceOf } from '@joinbud/di';
import { resource } from '@joinbud/resource';
import { createReactiveScope, signal } from '@joinbud/signals';

// #region statuses
const userId = signal('u1');
let failNext = false;
const profile = resource({
  params: userId,
  loader: async ({ params }) => {
    if (failNext) throw new Error('Profile service unavailable');
    return { id: params, name: params === 'u1' ? 'Ada' : 'Grace' };
  },
});

const statuses: string[] = [];
profile.status.subscribe((status) => statuses.push(status), { emitInitial: true });

profile.activate(); // 'loading', then 'success'
// Later: userId.set('u2') gives 'refreshing', then 'success' or 'error'.
// #endregion

// #region results
// refresh() and preload() resolve to a result; a failed load does not reject.
const result = await profile.refresh(); // requires an active resource
if (result.status === 'success') console.log(result.value.name);
else if (result.status === 'error') console.log('failed', result.error);
else console.log('superseded or cancelled');
// #endregion

// #region cancel
const scope = createReactiveScope();
const search = resource({
  params: () => 'standing desk',
  owner: scope,
  loader: ({ params, abortSignal }) =>
    new Promise<string[]>((resolve, reject) => {
      const timer = setTimeout(() => resolve([`${params} results`]), 1000);
      // Pass the abort signal on, so cancelled work stops early.
      abortSignal.addEventListener('abort', () => {
        clearTimeout(timer);
        reject(abortSignal.reason);
      });
    }),
});

scope.activate(); // starts loading
search.cancel(); // aborts this run: status 'cancelled', previous value kept
scope.dispose(); // stops observing and releases the resource for good
// #endregion

// #region service
// In an application, a service owns the resource through its lifecycle hooks.
@injectable({ providedIn: 'root' })
function createOrderHistory() {
  const page = signal(1);
  const orders = resource({
    params: page,
    loader: async ({ params }) => [`order page ${params}`],
  });
  onActivate(() => {
    orders.activate(); // load while the owner is active
    return orders.deactivate; // stop and cancel when it deactivates
  });
  onDispose(orders.dispose);
  return { page, orders };
}
const orderHistory = serviceOf(createOrderHistory);
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
await settle();
assert.equal(result.status, 'success');
assert.deepEqual(statuses.slice(0, 3), ['idle', 'loading', 'success']);
failNext = true;
userId.set('u2');
await settle();
assert.equal(profile.status(), 'error');
assert.equal(profile.value()?.name, 'Ada'); // the last good value is kept
assert.match(String(profile.error()), /unavailable/);
failNext = false;
userId.set('u3');
await settle();
assert.equal(profile.value()?.name, 'Grace');
assert.equal(profile.error(), undefined);
profile.deactivate();
await assert.rejects(async () => profile.refresh(), /active owner/);
assert.deepEqual(await profile.preload(), {
  status: 'success',
  value: { id: 'u3', name: 'Grace' },
});
profile.dispose();

assert.equal(search.status(), 'cancelled');
assert.equal(search.value(), undefined);
assert.throws(() => search.activate(), /disposed/);

const root = createInjector();
const history = root.get(orderHistory);
assert.equal(history.orders.status(), 'idle');
root.activate();
await settle();
assert.deepEqual(history.orders.value(), ['order page 1']);
history.page.set(2);
await settle();
assert.deepEqual(history.orders.value(), ['order page 2']);
root.dispose();
assert.throws(() => history.orders.activate(), /disposed/);
