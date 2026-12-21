/** Keep an invoice total current with JoinBud Delta: a maintained collection sum, a store field and computed values. */
import assert from 'node:assert/strict';
import {
  batch,
  computed,
  createReactiveScope,
  effect,
  flushEffects,
  signal,
  untracked,
} from '@joinbud/delta';
import { collection } from '@joinbud/delta/collections';
import { store } from '@joinbud/delta/store';

// #region state
interface Line {
  id: string;
  quantity: number;
  /** Integer minor units: paise or cents. */
  unitPriceMinor: number;
}

const invoice = store({ customer: 'Acme', taxBasisPoints: 1800 });
const lines = collection({
  key: (line: Line) => line.id,
  initial: [
    { id: 'A', quantity: 2, unitPriceMinor: 5000 },
    { id: 'B', quantity: 1, unitPriceMinor: 10_000 },
  ],
});
const discountMinor = signal(0);
// #endregion

// #region derived
// Maintained one changed line at a time: editing line A does not re-add line B.
const subtotal = lines.sum((line) => line.quantity * line.unitPriceMinor);
const base = computed(() => subtotal() - discountMinor());
const tax = computed(() => Math.round((base() * invoice.field('taxBasisPoints')()) / 10_000));
const total = computed(() => base() + tax());
// #endregion

// #region react
// Effects run when what they read changes; a scope owns them and stops them.
const printed: number[] = [];
const scope = createReactiveScope();
scope.run(() => effect(() => void printed.push(total())));
scope.activate();
flushEffects(scope); // effects run on a microtask; flush to run them now
// #endregion

// #region write
// Writes apply at once; `batch` only delays notifications to its end.
batch(() => {
  lines.patch('A', { quantity: 3 });
  discountMinor.set(500);
});
console.log(total()); // 28910

// `untracked` reads without making the surrounding computed depend on the value.
const label = computed(() => `${untracked(() => invoice.field('customer')())}: ${total()}`);
// #endregion

assert.deepEqual([subtotal(), base(), tax(), total()], [25_000, 24_500, 4410, 28_910]);
flushEffects(scope);
assert.deepEqual(printed, [23_600, 28_910]); // once before the batch, once after it
scope.dispose();
assert.equal(label(), 'Acme: 28910');
invoice.field('customer').set('Globex');
assert.equal(label(), 'Acme: 28910'); // the customer was read untracked
