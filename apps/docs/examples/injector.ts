/** Share app-wide services, give each editor screen its own draft and swap a value for tests. */
import assert from 'node:assert/strict';
import {
  createInjector,
  inject,
  injectable,
  onActivate,
  onDispose,
  runInInjectionContext,
  serviceOf,
} from '@joinbud/di';
import { signal } from '@joinbud/signals';

// #region define
// Configuration with a default. A `providedIn: 'root'` service needs no provider anywhere:
// the root builds it the first time something asks.
@injectable({ providedIn: 'root' })
export function apiUrl() {
  return 'https://api.example.com';
}
export const ApiUrl = serviceOf(apiUrl);

// A service: Joinbud calls the function once per owner and caches what it returns.
@injectable({ providedIn: 'root' })
export function createApi() {
  const baseUrl = inject(ApiUrl); // dependencies are injected while the factory runs
  return {
    load: (id: string) => `${baseUrl}/invoices/${id}`,
  };
}
export const Api = serviceOf(createApi);
// #endregion

// #region lifecycle
// No `providedIn`: not shared. Each screen that lists it gets its own instance.
@injectable()
export function createInvoiceDraft() {
  const client = inject(Api); // shared from the root
  const total = signal(0); // private to this screen

  // Factories only allocate. Start external work when the screen is active...
  onActivate(() => {
    const timer = setInterval(() => console.log('autosave', total()), 5000);
    return () => clearInterval(timer); // ...and stop it when it is not.
  });
  onDispose(() => console.log('draft closed'));

  return { client, total };
}
export const InvoiceDraft = serviceOf(createInvoiceDraft);
// #endregion

// #region injectors
// Outside React, an injector owns the instances. The root lists nothing: root services
// build themselves there.
const app = createInjector();

// Two editor screens: children of the root, each with its own draft.
const left = app.createChild({ providers: [InvoiceDraft] });
const right = app.createChild({ providers: [InvoiceDraft] });

left.get(InvoiceDraft).total.set(120);
right.get(InvoiceDraft).total(); // 0: the drafts are independent
left.get(InvoiceDraft).client === right.get(InvoiceDraft).client; // true: one shared Api
// #endregion

// #region testing
// In tests, provide a different value for the same key. A root's own providers win over
// the default, and everything that injects ApiUrl gets the test value.
const testApp = createInjector({
  providers: [{ provide: ApiUrl, useValue: 'http://localhost:4000' }],
});
runInInjectionContext(testApp, () => inject(Api).load('42')); // 'http://localhost:4000/invoices/42'
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
assert.equal(right.get(InvoiceDraft).total(), 0);
assert.equal(left.get(InvoiceDraft).total(), 120);
assert.equal(left.get(InvoiceDraft).client, right.get(InvoiceDraft).client);
assert.equal(app.get(Api).load('7'), 'https://api.example.com/invoices/7');
assert.equal(
  runInInjectionContext(testApp, () => inject(Api).load('42')),
  'http://localhost:4000/invoices/42',
);

// Staged resolution: nothing activates until the resolution is committed.
const events: string[] = [];
@injectable()
function createWatcher() {
  onActivate(() => {
    events.push('started');
    return () => {
      events.push('stopped');
    };
  });
  onDispose(() => {
    events.push('disposed');
  });
  return {};
}
const Watcher = serviceOf(createWatcher);
const screen = app.createChild({ providers: [Watcher] });
screen.activate();
const staged = screen.beginResolution();
staged.get(Watcher);
assert.deepEqual(events, []);
staged.commit();
assert.deepEqual(events, ['started']);
screen.dispose();
assert.deepEqual(events, ['started', 'stopped', 'disposed']);
left.dispose();
right.dispose();
app.dispose();
testApp.dispose();
