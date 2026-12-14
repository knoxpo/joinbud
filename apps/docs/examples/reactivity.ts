/** Derive invoice values, keep a valid currency selection and run effects inside an editor scope. */
import assert from 'node:assert/strict';
import {
  batch,
  combine,
  computed,
  createReactiveScope,
  effect,
  flushEffects,
  linkedSignal,
  mergeSignals,
  select,
  signal,
  untracked,
  watch,
} from '@joinbud/signals';

// #region derived
const quantity = signal(2);
const unitPrice = signal(125);

// computed: any calculation over other signals.
const total = computed(() => quantity() * unitPrice());

// Helpers for common shapes of derived state:
const line = mergeSignals({ quantity, unitPrice }); // { quantity, unitPrice }
const pair = combine([quantity, unitPrice]); // [quantity, unitPrice]
const units = select(line, (value) => value.quantity); // one projected field
// #endregion

// #region linked
// A selection that depends on a list. When the list changes, keep the
// user's choice if it is still available, otherwise pick the first entry.
const currencies = signal(['USD', 'EUR']);
const currency = linkedSignal<string[], string>({
  source: currencies,
  computation: (list, previous) =>
    previous && list.includes(previous.value) ? previous.value : (list[0] ?? 'USD'),
});

currency.set('EUR'); // the user picks EUR
currencies.set(['GBP', 'EUR']); // EUR is still offered: kept
currencies.set(['GBP']); // EUR is gone: falls back to GBP
// #endregion

// #region batch
// Observers run once, after both writes, and see the settled total.
batch(() => {
  quantity.set(3);
  unitPrice.set(150);
});
// #endregion

// #region scope
// Effects belong to a scope, which decides when they run and when they stop.
const editor = createReactiveScope();
const operator = signal('Sam');
const log: string[] = [];

editor.run(() => {
  // Reruns whenever total or currency changes. `untracked` reads the
  // operator without depending on it: a rename alone is not an edit.
  effect(() => {
    log.push(`${total()} ${currency()} by ${untracked(operator)}`);
  });

  // watch tracks one source and gets the current and previous values.
  watch(total, (current, previous) => {
    if (previous !== undefined) log.push(`total ${previous} → ${current}`);
  });
});

editor.activate(); // start effects (they run on a microtask)
// ...
editor.dispose(); // stop effects and run cleanups when the editor closes
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
assert.equal(total(), 450);
assert.deepEqual(line(), { quantity: 3, unitPrice: 150 });
assert.deepEqual(pair(), [3, 150]);
assert.equal(units(), 3);
assert.equal(currency(), 'GBP');

const errors: unknown[] = [];
const preview = createReactiveScope({ onError: (error) => errors.push(error) });
const seen: string[] = [];
const lifecycle: string[] = [];
preview.onActivate(() => {
  lifecycle.push('opened');
  return () => {
    lifecycle.push('closed');
  };
});
preview.onDispose(() => {
  lifecycle.push('disposed');
});
preview.run(() => {
  effect(() => {
    seen.push(`${total()} ${currency()} by ${untracked(operator)}`);
  });
  watch(
    total,
    (current, previous) => {
      seen.push(`total ${previous} → ${current}`);
    },
    { emitInitial: true },
  );
});
preview.activate();
flushEffects(preview);
operator.set('Jo');
flushEffects(preview);
quantity.set(4);
flushEffects(preview);
preview.deactivate();
quantity.set(5);
flushEffects(preview);
preview.dispose();
assert.deepEqual(seen, [
  '450 GBP by Sam',
  'total undefined → 450',
  '600 GBP by Jo',
  'total 450 → 600',
]);
assert.deepEqual(lifecycle, ['opened', 'closed', 'disposed']);
assert.deepEqual(errors, []);
assert.deepEqual(log, []);
