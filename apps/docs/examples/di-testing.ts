/** Replace services and configuration in tests with fakes and override, and drive a service's lifecycle by hand. */
import assert from 'node:assert/strict';
import { createInjector, inject, injectable, onActivate, override, serviceOf, token } from '@joinbud/di';
import { signal } from '@joinbud/signals';

// #region fake
interface InvoiceApi {
  list(): string[];
}
@injectable({ providedIn: 'root' })
function createInvoiceApi(): InvoiceApi {
  return { list: () => [] /* calls the server */ };
}
const invoiceApi = serviceOf(createInvoiceApi);

@injectable({ providedIn: 'root' })
function createInvoiceList() {
  return { rows: inject(invoiceApi).list() };
}
const invoiceList = serviceOf(createInvoiceList);

// In a test, provide a fake in a fresh root. The real factory never runs.
const test = createInjector({
  providers: [{ provide: invoiceApi, useValue: { list: () => ['INV-1', 'INV-2'] } }],
});
test.get(invoiceList).rows; // ['INV-1', 'INV-2']
// #endregion

// #region override
const ApiUrl = token<string>('ApiUrl');
const Retries = token<number>('Retries');
// The providers your application starts with, imported by the test.
const appProviders = [
  { provide: ApiUrl, useValue: 'https://api.example.com' },
  { provide: Retries, useValue: 3 },
] as const; // a tuple, so the spread below type-checks

const testRoot = createInjector({
  providers: [
    ...appProviders,
    override({ provide: ApiUrl, useValue: 'http://localhost:4000' }), // replaced on purpose
  ],
});
testRoot.get(ApiUrl); // 'http://localhost:4000'
// #endregion

// #region lifecycle
@injectable({ providedIn: 'root' })
function createClock() {
  const ticks = signal(0);
  onActivate(() => {
    const timer = setInterval(() => ticks.update((n) => n + 1), 1000);
    return () => clearInterval(timer);
  });
  return { ticks };
}
const clock = serviceOf(createClock);

const injector = createInjector(); // one root per test keeps tests independent
const { ticks } = injector.get(clock); // built, but no timer yet
injector.activate(); // the timer starts here
injector.dispose(); // and stops here: call this in afterEach
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
assert.deepEqual(test.get(invoiceList).rows, ['INV-1', 'INV-2']);
assert.deepEqual(createInjector().get(invoiceList).rows, []);
assert.equal(testRoot.get(ApiUrl), 'http://localhost:4000');
assert.equal(testRoot.get(Retries), 3);
assert.throws(
  () => createInjector({ providers: [...appProviders, { provide: ApiUrl, useValue: 'http://x' }] }),
  /Duplicate provider: ApiUrl/,
);
assert.equal(ticks(), 0);
assert.throws(() => injector.get(clock), /disposed/);
test.dispose();
testRoot.dispose();
