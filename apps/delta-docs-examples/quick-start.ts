// docs/delta/README.md: quick start.
import assert from 'node:assert/strict';
import { batch, computed, createReactiveScope, effect, flushEffects, signal } from '@joinbud/delta';
import { collection } from '@joinbud/delta/collections';
import { store } from '@joinbud/delta/store';

interface Line {
  id: string;
  quantity: number;
  unitPriceMinor: number; // integer minor units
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

// Maintained per changed line, not recomputed over every line.
const subtotal = lines.sum((line) => line.quantity * line.unitPriceMinor);
const base = computed(() => subtotal() - discountMinor());
const tax = computed(() => Math.round((base() * invoice.field('taxBasisPoints')()) / 10_000));
const total = computed(() => base() + tax());

// Effects belong to a scope: they start when it is activated and stop when it is disposed.
const scope = createReactiveScope();
const printed: number[] = [];
scope.run(() => effect(() => void printed.push(total())));
scope.activate();
flushEffects(scope);

batch(() => {
  lines.patch('A', { quantity: 3 });
  discountMinor.set(500);
});
flushEffects(scope);

assert.deepEqual([subtotal(), base(), tax(), total()], [25_000, 24_500, 4410, 28_910]);
assert.deepEqual(printed, [23_600, 28_910]);
scope.dispose();
