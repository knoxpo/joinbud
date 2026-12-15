/** Select slices of a cart store, compare selections, and read them from React or plain code. */
import assert from 'node:assert/strict';
import { useSignalValue } from '@joinbud/react';
import { computed } from '@joinbud/signals';
import { store } from '@joinbud/store';
import { renderToString } from 'react-dom/server';

// #region select
interface Cart {
  lines: readonly { sku: string; quantity: number }[];
  coupon: string | null;
}
const cart = store<Cart>({ lines: [{ sku: 'DESK-01', quantity: 1 }], coupon: null });

// A selection is a read-only signal. It recomputes when the state changes,
// and notifies only when its own result changes.
const hasCoupon = cart.select((state) => state.coupon !== null);
const skus = cart.select(
  (state) => state.lines.map((line) => line.sku),
  // A new array every time, so compare the contents instead of the reference.
  (a, b) => a.length === b.length && a.every((sku, i) => sku === b[i]),
);

// Selections combine with other signals like any computed value.
const label = computed(() => `${skus().length} products${hasCoupon() ? ', coupon applied' : ''}`);
console.log(label()); // '1 products'
// #endregion

// #region view-react react
// Create the selection once, next to the store, not inside the component.
const lineCount = cart.select((state) => state.lines.length);

function CartBadge() {
  // The component re-renders only when this selection changes.
  const count = useSignalValue(lineCount);
  return <span>{`${count} in cart`}</span>;
}
// #endregion

// #region view-plain plain
// Without React, subscribe to the selection. The callback runs on each change.
const stop = skus.subscribe((list) => console.log('SKUs now', list));
cart.patch({ coupon: 'SPRING' }); // skus did not change: no callback
stop();
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
const calls: string[][] = [];
const stopCheck = skus.subscribe((list) => calls.push([...list]));
cart.patch({ coupon: null });
cart.patch((state) => ({ lines: [...state.lines] })); // same SKUs, new array
assert.equal(calls.length, 0);
cart.patch((state) => ({ lines: [...state.lines, { sku: 'LAMP-02', quantity: 2 }] }));
assert.deepEqual(calls, [['DESK-01', 'LAMP-02']]);
stopCheck();
assert.equal(label(), '2 products');
assert.equal(renderToString(<CartBadge />), '<span>2 in cart</span>');
