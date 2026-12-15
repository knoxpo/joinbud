/** Name configuration with tokens, build shared and per-screen state with services, and collect plugins with a multi token. */
import assert from 'node:assert/strict';
import { createInjector, inject, service, token } from '@joinbud/di';
import { signal } from '@joinbud/signals';

// #region token
// A token names a value and carries its type. It knows nothing about how to build it.
const ApiUrl = token<string>('ApiUrl');

const app = createInjector({
  providers: [{ provide: ApiUrl, useValue: 'https://api.example.com' }],
});
app.get(ApiUrl); // 'https://api.example.com'
// #endregion

// #region service
// A service is a key that also knows how to build its value.
// `providedIn: 'root'`: one instance per root injector, created on first use.
const settings = service(
  () => {
    const theme = signal<'light' | 'dark'>('light');
    return { theme, toggle: () => theme.update((t) => (t === 'light' ? 'dark' : 'light')) };
  },
  { name: 'Settings', providedIn: 'root' },
);

const shell = createInjector(); // nothing to list: the root binds it on demand
const theme = shell.get(settings);
shell.get(settings) === theme; // true: cached by its owner
// #endregion

// #region scoped
// The default, `providedIn: null`, binds nowhere. Each injector that lists it gets its own instance.
const invoiceDraft = service(() => ({ lines: signal<string[]>([]) }), { name: 'InvoiceDraft' });

const root = createInjector();
const first = root.createChild({ providers: [invoiceDraft] });
const second = root.createChild({ providers: [invoiceDraft] });
first.get(invoiceDraft) === second.get(invoiceDraft); // false: one draft per screen
// root.get(invoiceDraft) throws 'Missing provider: InvoiceDraft'
// #endregion

// #region factory
// A factory runs once per owner, synchronously, the first time something asks for it.
// `inject` reads its dependencies while it runs.
const Locale = token<string>('Locale');
const formatter = service(
  () => {
    const locale = inject(Locale);
    const money = new Intl.NumberFormat(locale, { style: 'currency', currency: 'EUR' });
    return { price: (cents: number) => money.format(cents / 100) };
  },
  { name: 'Formatter', providedIn: 'root' },
);

const german = createInjector({ providers: [{ provide: Locale, useValue: 'de-DE' }] });
german.get(formatter).price(1999); // '19,99 €'
// #endregion

// #region multi
// A multi token collects contributions from several providers into a frozen array.
const SearchSources = token<string>('SearchSources', { multi: true });

const search = createInjector({
  providers: [
    { provide: SearchSources, useValue: 'invoices', multi: true },
    { provide: SearchSources, useValue: 'customers', multi: true },
  ],
});
search.get(SearchSources); // ['invoices', 'customers']
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
assert.equal(app.get(ApiUrl), 'https://api.example.com');
assert.equal(shell.get(settings), shell.get(settings));
shell.get(settings).toggle();
assert.equal(shell.get(settings).theme(), 'dark');
assert.notEqual(createInjector().get(settings), shell.get(settings));
assert.notEqual(first.get(invoiceDraft), second.get(invoiceDraft));
assert.throws(() => root.get(invoiceDraft), /Missing provider: InvoiceDraft/);
assert.equal(german.get(formatter).price(1999).replace(/\s/g, ' '), '19,99 €');
assert.deepEqual(search.get(SearchSources), ['invoices', 'customers']);
assert.ok(Object.isFrozen(search.get(SearchSources)));
assert.throws(() => createInjector().get(formatter), /Missing provider: Locale/);
for (const injector of [app, shell, root, german, search]) injector.dispose();
