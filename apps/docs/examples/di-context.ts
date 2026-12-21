/** Call inject from factories, from helper functions and from runInInjectionContext, and capture values before an await. */
import assert from 'node:assert/strict';
import { createInjector, inject, injectable, onActivate, runInInjectionContext, serviceOf, token } from '@joinbud/di';

// The example's requests go to this in-memory stand-in, so it runs offline.
globalThis.fetch = (async (url: string) => Response.json({ url })) as typeof fetch;

// #region helper
const Currency = token<string>('Currency');

// A plain function that calls inject. It works wherever an injection context is active.
function injectMoney() {
  const format = new Intl.NumberFormat('en-US', { style: 'currency', currency: inject(Currency) });
  return (cents: number) => format.format(cents / 100);
}

// Inside a factory, the context is already there.
@injectable({ providedIn: 'root' })
function createReceipt() {
  return { total: injectMoney() };
}
const receipt = serviceOf(createReceipt);

const shop = createInjector({ providers: [{ provide: Currency, useValue: 'USD' }] });
shop.get(receipt).total(1250); // '$12.50'
// Anywhere else, provide it with runInInjectionContext.
runInInjectionContext(shop, injectMoney)(300); // '$3.00'
// #endregion

// #region async
const ApiBase = token<string>('ApiBase');
const request = createInjector({
  providers: [{ provide: ApiBase, useValue: 'https://api.example.com' }],
});

async function loadInvoice(id: string) {
  const base = inject(ApiBase); // read everything you need before the first await
  const response = await fetch(`${base}/invoices/${id}`);
  // inject(ApiBase) here would throw: the context ended at the await.
  return response.json();
}

await runInInjectionContext(request, () => loadInvoice('42'));
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
assert.equal(shop.get(receipt).total(1250), '$12.50');
assert.equal(runInInjectionContext(shop, injectMoney)(300), '$3.00');
assert.deepEqual(await runInInjectionContext(request, () => loadInvoice('42')), {
  url: 'https://api.example.com/invoices/42',
});
assert.throws(() => injectMoney(), /inject requires a synchronous injection context/);
await assert.rejects(
  runInInjectionContext(request, async () => {
    await Promise.resolve();
    return inject(ApiBase);
  }),
  /synchronous injection context/,
);
// Lifecycle hooks belong to factories only.
assert.throws(
  () => runInInjectionContext(shop, () => onActivate(() => {})),
  /onActivate requires a service factory/,
);
// A disposed injector cannot provide a context.
request.dispose();
assert.throws(() => runInInjectionContext(request, () => 1), /disposed/);
shop.dispose();
