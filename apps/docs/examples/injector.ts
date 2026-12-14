/** Open two independent invoice editors with a shared, lazily constructed configuration. */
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

const currency = token<string>('Currency');
const eventLog: string[] = [];
const settings = service(() => ({ currency: inject(currency) }), {
  name: 'Settings',
  providedIn: 'root',
});
const invoice = service(
  () => {
    const settingsForRequest = inject(settings);
    const draft = signal(0);
    onActivate(() => {
      eventLog.push('listening');
      return () => {
        eventLog.push('stopped');
      };
    });
    onDispose(() => {
      eventLog.push('closed');
    });
    return { settings: settingsForRequest, draft };
  },
  { name: 'Invoice', providedIn: null },
);
const app = createInjector({
  providers: [
    { provide: currency, useValue: 'USD' },
    override({ provide: currency, useValue: 'INR' }),
  ],
});
try {
  const left = app.createChild({ providers: [invoice] });
  const right = app.createChild({ providers: [invoice] });
  const staged = left.beginResolution();
  const first = staged.get(invoice);
  assert.deepEqual(eventLog, []);
  staged.commit();
  left.activate();
  first.draft.set(120);
  assert.equal(right.get(invoice).draft(), 0);
  assert.equal(runInInjectionContext(left, () => inject(settings)).currency, 'INR');
  assert.equal(right.get(invoice).settings, first.settings);
  left.dispose();
  assert.deepEqual(eventLog, ['listening', 'stopped', 'closed']);
} finally {
  app.dispose();
}
