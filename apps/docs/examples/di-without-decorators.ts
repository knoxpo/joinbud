/** Write the same services with service(), for projects or libraries without the decorators plugin. */
import assert from 'node:assert/strict';
import { createInjector, inject, service, token } from '@joinbud/di';
import { signal } from '@joinbud/signals';

// #region equivalent
// `@injectable({ providedIn: 'root' }) export function createSettings() {...}` is this:
export const Settings = service(() => ({ theme: signal<'light' | 'dark'>('light') }), {
  name: 'Settings',
  providedIn: 'root',
});

// And `@injectable() export function createDraft() {...}`, explicit, is this:
const Locale = token<string>('Locale');
export const Draft = service(() => ({ locale: inject(Locale), text: signal('') }), {
  name: 'Draft',
});
// #endregion

const app = createInjector();
assert.equal(app.get(Settings).theme(), 'light');
const screen = app.createChild({ providers: [{ provide: Locale, useValue: 'de-DE' }, Draft] });
assert.equal(screen.get(Draft).locale, 'de-DE');
assert.throws(() => app.get(Draft), /Missing provider: Draft/);
app.dispose();
