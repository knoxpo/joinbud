/** Share app-wide services, give each editor screen its own draft and swap a value for tests. */
import assert from 'node:assert/strict';
import {
  createInjector,
  inject,
  onActivate,
  onDispose,
  override,
  runInInjectionContext,
  service,
  token,
} from '@joinbud/di';
import { signal } from '@joinbud/signals';

// #region define
// A token names a value you provide, such as configuration.
export const ApiUrl = token<string>('ApiUrl');

// A service is a key that also knows how to build its value.
// `providedIn: 'root'` means one shared instance per application.
export const api = service(
  () => {
    const baseUrl = inject(ApiUrl); // dependencies are injected while the factory runs
    return {
      load: (id: string) => `${baseUrl}/invoices/${id}`,
    };
  },
  { name: 'Api', providedIn: 'root' },
);
// #endregion

// #region lifecycle
// `providedIn: null`: not shared. Each screen that lists it gets its own instance.
export const invoiceDraft = service(
  () => {
    const client = inject(api); // shared from the root
    const total = signal(0); // private to this screen

    // Factories only allocate. Start external work when the screen is active...
    onActivate(() => {
      const timer = setInterval(() => console.log('autosave', total()), 5000);
      return () => clearInterval(timer); // ...and stop it when it is not.
    });
    onDispose(() => console.log('draft closed'));

    return { client, total };
  },
  { name: 'InvoiceDraft', providedIn: null },
);
// #endregion

// #region injectors
// The application root provides configuration.
const app = createInjector({
  providers: [{ provide: ApiUrl, useValue: 'https://api.example.com' }],
});

// Two editor screens: children of the root, each with its own draft.
const left = app.createChild({ providers: [invoiceDraft] });
const right = app.createChild({ providers: [invoiceDraft] });

left.get(invoiceDraft).total.set(120);
right.get(invoiceDraft).total(); // 0: the drafts are independent
left.get(invoiceDraft).client === right.get(invoiceDraft).client; // true: one shared Api
// #endregion

// #region testing
// In tests, replace a binding explicitly with override(...).
const testApp = createInjector({
  providers: [
    { provide: ApiUrl, useValue: 'https://api.example.com' },
    override({ provide: ApiUrl, useValue: 'http://localhost:4000' }),
  ],
});
runInInjectionContext(testApp, () => inject(api).load('42')); // 'http://localhost:4000/invoices/42'
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
assert.equal(right.get(invoiceDraft).total(), 0);
assert.equal(left.get(invoiceDraft).total(), 120);
assert.equal(left.get(invoiceDraft).client, right.get(invoiceDraft).client);
assert.equal(
  runInInjectionContext(testApp, () => inject(api).load('42')),
  'http://localhost:4000/invoices/42',
);

// Staged resolution: nothing activates until the resolution is committed.
const events: string[] = [];
const watcher = service(
  () => {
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
  },
  { name: 'Watcher', providedIn: null },
);
const screen = app.createChild({ providers: [watcher] });
screen.activate();
const staged = screen.beginResolution();
staged.get(watcher);
assert.deepEqual(events, []);
staged.commit();
assert.deepEqual(events, ['started']);
screen.dispose();
assert.deepEqual(events, ['started', 'stopped', 'disposed']);
left.dispose();
right.dispose();
app.dispose();
testApp.dispose();
