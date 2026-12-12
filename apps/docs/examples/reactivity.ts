/** Keep a live invoice preview and its audit log within the editor's lifetime. */
import assert from 'node:assert/strict';
import {
  batch,
  combine,
  computed,
  createReactiveScope,
  effect,
  flushEffects,
  type LinkedPrevious,
  type LinkedSignalOptions,
  linkedSignal,
  mergeSignals,
  type ReactiveScope,
  type ReactiveScopeOptions,
  select,
  signal,
  untracked,
  type WatchOptions,
  watch,
} from '@joinbud/signals';

const quantity = signal(2);
const unitPriceMinor = signal(125);
const line = mergeSignals({ quantity, unitPriceMinor });
const quantityOnly = select(line, (snapshot) => snapshot.quantity);
const inputs = combine([quantity, unitPriceMinor]);
const total = combine([quantity, unitPriceMinor], ([units, price]) => units * price);

const currencies = signal<readonly string[]>(['USD', 'EUR']);
function keepCurrency(
  next: readonly string[],
  previous: LinkedPrevious<readonly string[], string> | undefined,
) {
  if (previous?.source.includes(previous.value) && next.includes(previous.value)) {
    return previous.value;
  }
  return next[0] ?? 'USD';
}
const selection: LinkedSignalOptions<readonly string[], string> = {
  source: currencies,
  computation: keepCurrency,
  equal: Object.is,
};
const currency = linkedSignal(selection);
currency.set('EUR');
currencies.set(['GBP', 'EUR']);
assert.equal(currency(), 'EUR');
currencies.set(['GBP']);
assert.equal(currency(), 'GBP');

const scopeErrors: unknown[] = [];
const policy: ReactiveScopeOptions = { onError: (error) => scopeErrors.push(error) };
const editor: ReactiveScope = createReactiveScope(policy);
const transitions: string[] = [];
editor.onActivate(() => {
  transitions.push('opened');
  return () => {
    transitions.push('closed');
  };
});
editor.onDispose(() => {
  transitions.push('disposed');
});

const operator = signal('Sam');
const preview = computed(() => `${total()} ${currency()}`);
const renders: string[] = [];
const updates: Array<[number | undefined, number]> = [];
const initialValue: WatchOptions = { emitInitial: true };
editor.run(() => {
  effect(() => {
    // A name change alone does not constitute an invoice edit.
    renders.push(`${preview()} by ${untracked(operator)}`);
  });
  watch(
    total,
    (current, previous) => {
      updates.push([previous, current]);
    },
    initialValue,
  );
});
assert.deepEqual(renders, []);
editor.activate();
flushEffects(editor);
assert.deepEqual(renders, ['250 GBP by Sam']);

operator.set('Jo');
flushEffects(editor);
assert.equal(renders.length, 1);
batch(() => {
  quantity.set(3);
  unitPriceMinor.set(150);
});
flushEffects(editor);
assert.deepEqual(line(), { quantity: 3, unitPriceMinor: 150 });
assert.equal(quantityOnly(), 3);
assert.deepEqual(inputs(), [3, 150]);
assert.deepEqual(renders, ['250 GBP by Sam', '450 GBP by Jo']);
assert.deepEqual(updates, [
  [undefined, 250],
  [250, 450],
]);

editor.deactivate();
quantity.set(4);
flushEffects(editor);
assert.equal(renders.length, 2);
editor.activate();
flushEffects(editor);
assert.equal(renders.at(-1), '600 GBP by Jo');
assert.deepEqual(updates.at(-1), [undefined, 600]);
editor.dispose();
assert.deepEqual(transitions, ['opened', 'closed', 'opened', 'closed', 'disposed']);
assert.deepEqual(scopeErrors, []);
