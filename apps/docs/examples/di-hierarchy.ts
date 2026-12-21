/** Nest injectors so screens share application services, keep their own state and narrow lookups with options. */
import assert from 'node:assert/strict';
import { createInjector, inject, injectable, serviceOf, token } from '@joinbud/di';
import { signal } from '@joinbud/signals';

// #region children
@injectable({ providedIn: 'root' })
function createApiClient() {
  return { fetchedAt: Date.now() };
}
const apiClient = serviceOf(createApiClient);

@injectable()
function createEditorDraft() {
  return { api: inject(apiClient), title: signal('') };
}
const editorDraft = serviceOf(createEditorDraft);

const app = createInjector();
const left = app.createChild({ providers: [editorDraft] });
const right = app.createChild({ providers: [editorDraft] });

left.get(editorDraft) === right.get(editorDraft); // false: each child owns a draft
left.get(editorDraft).api === right.get(editorDraft).api; // true: both reach the root's client
// #endregion

// #region owner
const Region = token<string>('Region');
@injectable({ providedIn: 'root' })
function createPricing() {
  return { region: inject(Region) };
}
const pricing = serviceOf(createPricing);

const store = createInjector({ providers: [{ provide: Region, useValue: 'eu' }] });
const usCheckout = store.createChild({ providers: [{ provide: Region, useValue: 'us' }] });
usCheckout.get(pricing).region; // 'eu': the factory runs in the root, which owns Pricing

// List the service in the child to give it an instance that sees the child's Region.
const usPricing = store.createChild({ providers: [{ provide: Region, useValue: 'us' }, pricing] });
usPricing.get(pricing).region; // 'us'
// #endregion

// #region lookup
const Theme = token<string>('Theme');
const Analytics = token<{ track(event: string): void }>('Analytics');

const site = createInjector({ providers: [{ provide: Theme, useValue: 'light' }] });
const panel = site.createChild({ providers: [{ provide: Theme, useValue: 'dark' }] });

panel.get(Theme); // 'dark': the nearest provider wins
panel.get(Theme, { skipSelf: true }); // 'light': start at the parent
panel.get(Theme, { self: true }); // 'dark': only this injector
panel.get(Analytics, { optional: true }); // undefined instead of an error
// #endregion

// #region multi
const MenuItems = token<string>('MenuItems', { multi: true });

const shell = createInjector({
  providers: [{ provide: MenuItems, useValue: 'Home', multi: true }],
});
const billing = shell.createChild({
  providers: [{ provide: MenuItems, useValue: 'Invoices', multi: true }],
});
billing.get(MenuItems); // ['Invoices']: the nearest injector's contributions
billing.get(MenuItems, { includeParent: true }); // ['Home', 'Invoices']: root first
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
assert.notEqual(left.get(editorDraft), right.get(editorDraft));
assert.equal(left.get(editorDraft).api, right.get(editorDraft).api);
assert.equal(left.get(editorDraft).api, app.get(apiClient));
assert.throws(() => app.get(editorDraft), /Missing provider: EditorDraft/);
assert.equal(usCheckout.get(pricing).region, 'eu');
assert.equal(usPricing.get(pricing).region, 'us');
assert.equal(panel.get(Theme), 'dark');
assert.equal(panel.get(Theme, { skipSelf: true }), 'light');
assert.equal(panel.get(Theme, { self: true }), 'dark');
assert.equal(panel.get(Analytics, { optional: true }), undefined);
assert.throws(() => panel.get(Analytics), /Missing provider: Analytics/);
assert.throws(() => panel.get(Theme, { self: true, skipSelf: true }), /cannot be combined/);
assert.deepEqual(billing.get(MenuItems), ['Invoices']);
assert.deepEqual(billing.get(MenuItems, { includeParent: true }), ['Home', 'Invoices']);
// A root service is bound per root: a second application gets its own instance.
assert.notEqual(createInjector().get(apiClient), app.get(apiClient));
// A service with providedIn: 'root' listed in a child gets a separate instance there.
const isolated = app.createChild({ providers: [apiClient] });
assert.notEqual(isolated.get(apiClient), app.get(apiClient));
// Disposing a parent makes its children unusable.
app.dispose();
assert.throws(() => left.get(editorDraft), /disposed/);
for (const injector of [store, site, shell]) injector.dispose();
