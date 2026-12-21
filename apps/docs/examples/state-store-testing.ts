/** Test a cart store on its own, through its service with a fake dependency, and count its notifications. */
import assert from 'node:assert/strict';
import { createInjector, inject, injectable, onActivate, serviceOf, token } from '@joinbud/di';
import { store } from '@joinbud/store';

// #region unit
// A store is plain TypeScript: create one per test and call its actions.
function createCart() {
  const cart = store({ skus: [] as readonly string[] });
  return {
    count: cart.select((state) => state.skus.length),
    add: (sku: string) => cart.patch((state) => ({ skus: [...state.skus, sku] })),
  };
}

const cart = createCart();
cart.add('DESK-01');
cart.add('LAMP-02');
cart.count(); // 2
// #endregion

// #region fake
interface Analytics {
  track(event: string): void;
}
const Analytics = token<Analytics>('Analytics');
@injectable({ providedIn: 'root' })
function createWishlist() {
  const analytics = inject(Analytics);
  const list = store({ skus: [] as readonly string[] });
  onActivate(() =>
    list.select((s) => s.skus.length).subscribe((n) => analytics.track(`wishlist:${n}`)),
  );
  return {
    state: list.state,
    add: (sku: string) => list.patch((s) => ({ skus: [...s.skus, sku] })),
  };
}
const wishlist = serviceOf(createWishlist);

// A fresh root per test, with a fake for the dependency.
const tracked: string[] = [];
const testRoot = createInjector({
  providers: [{ provide: Analytics, useValue: { track: (event: string) => tracked.push(event) } }],
});
const list = testRoot.get(wishlist);
testRoot.activate(); // onActivate work starts here
list.add('DESK-01');
tracked; // ['wishlist:1']
testRoot.dispose(); // in afterEach
// #endregion

// #region notifications
// Count notifications to check that a change wakes up only what it should.
const profile = store({ name: 'Ada', theme: 'light' as 'light' | 'dark' });
const names: string[] = [];
const stop = profile.select((state) => state.name).subscribe((name) => names.push(name));

profile.patch({ theme: 'dark' }); // the name did not change
profile.patch({ name: 'Grace' });
stop();
names; // ['Grace']
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
assert.equal(cart.count(), 2);
assert.equal(createCart().count(), 0);
assert.deepEqual(tracked, ['wishlist:1']);
assert.deepEqual(list.state().skus, ['DESK-01']);
assert.throws(() => testRoot.get(wishlist), /disposed/);
assert.deepEqual(names, ['Grace']);
