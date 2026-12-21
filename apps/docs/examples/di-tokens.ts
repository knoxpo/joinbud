/** Name configuration with tokens, build shared and per-screen state with services, and collect plugins with a multi token. */
import assert from 'node:assert/strict';
import { createInjector, inject, injectable, serviceOf, token } from '@joinbud/di';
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
// A service is a function that builds a value; `serviceOf` gives you its key.
// `providedIn: 'root'`: one instance per root injector, created on first use.
@injectable({ providedIn: 'root' })
function createSettings() {
  const theme = signal<'light' | 'dark'>('light');
  return { theme, toggle: () => theme.update((t) => (t === 'light' ? 'dark' : 'light')) };
}
const Settings = serviceOf(createSettings);

const shell = createInjector(); // nothing to list: the root binds it on demand
const theme = shell.get(Settings);
shell.get(Settings) === theme; // true: cached by its owner
// #endregion

// #region scoped
// Without `providedIn` it binds nowhere. Each injector that lists it gets its own instance.
@injectable()
function createInvoiceDraft() {
  return { lines: signal<string[]>([]) };
}
const InvoiceDraft = serviceOf(createInvoiceDraft);

const root = createInjector();
const first = root.createChild({ providers: [InvoiceDraft] });
const second = root.createChild({ providers: [InvoiceDraft] });
first.get(InvoiceDraft) === second.get(InvoiceDraft); // false: one draft per screen
// root.get(InvoiceDraft) throws 'Missing provider: InvoiceDraft'
// #endregion

// #region factory
// A factory runs once per owner, synchronously, the first time something asks for it.
// `inject` reads its dependencies while it runs.
const Locale = token<string>('Locale');

@injectable({ providedIn: 'root' })
function createFormatter() {
  const locale = inject(Locale);
  const money = new Intl.NumberFormat(locale, { style: 'currency', currency: 'EUR' });
  return { price: (cents: number) => money.format(cents / 100) };
}
const Formatter = serviceOf(createFormatter);

const german = createInjector({ providers: [{ provide: Locale, useValue: 'de-DE' }] });
german.get(Formatter).price(1999); // '19,99 €'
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
assert.equal(shell.get(Settings), theme);
shell.get(Settings).toggle();
assert.equal(shell.get(Settings).theme(), 'dark');
assert.notEqual(createInjector().get(Settings), shell.get(Settings));
assert.notEqual(first.get(InvoiceDraft), second.get(InvoiceDraft));
assert.throws(() => root.get(InvoiceDraft), /Missing provider: InvoiceDraft/);
assert.equal(german.get(Formatter).price(1999).replace(/\s/g, ' '), '19,99 €');
assert.deepEqual(search.get(SearchSources), ['invoices', 'customers']);
assert.ok(Object.isFrozen(search.get(SearchSources)));
assert.throws(() => createInjector().get(Formatter), /Missing provider: Locale/);
for (const injector of [app, shell, root, german, search]) injector.dispose();
