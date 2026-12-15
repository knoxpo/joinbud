/** Share signals between React components, derive values and keep local signal state. */
import assert from 'node:assert/strict';
import { useRenderValue, useSignal, useSignalValue } from '@joinbud/react';
import { computed, signal } from '@joinbud/signals';
import { renderToString } from 'react-dom/server';

// #region state
// Signals can live outside components. A component that reads one re-renders
// when it changes, and components that do not read it are left alone.
interface CartItem {
  name: string;
  price: number;
  quantity: number;
}

const cart = signal<CartItem[]>([
  { name: 'Coffee beans', price: 14, quantity: 1 },
  { name: 'Filter papers', price: 4, quantity: 2 },
]);

// Computed values are cached and recalculate only when something they read changes.
const itemCount = computed(() => cart().reduce((count, item) => count + item.quantity, 0));
const total = computed(() => cart().reduce((sum, item) => sum + item.price * item.quantity, 0));

export function addToCart(name: string, price: number) {
  // Write a new array: signals compare values by reference.
  cart.update((items) => [...items, { name, price, quantity: 1 }]);
}
// #endregion

// #region read react
export function CartBadge() {
  // Subscribe to exactly one signal.
  const count = useSignalValue(itemCount);
  return <span className="badge">{`${count} items`}</span>;
}

export function CartTotal({ currency }: { currency: string }) {
  // Combine any signals with props in one render calculation.
  const label = useRenderValue(() => `${currency} ${total().toFixed(2)}`);
  return <strong>{label}</strong>;
}
// #endregion

// #region local react
export function QuantityPicker() {
  // useSignal is component-local state that is also a signal,
  // so it can be passed to services or computed values.
  const quantity = useSignal(1);
  const value = useSignalValue(quantity);
  return (
    <button type="button" onClick={() => quantity.update((n) => n + 1)}>
      {`Quantity: ${value}`}
    </button>
  );
}
// #endregion

// Verification: CI renders these components on the server and checks the output.
assert.equal(renderToString(<CartBadge />), '<span class="badge">3 items</span>');
assert.equal(renderToString(<CartTotal currency="EUR" />), '<strong>EUR 22.00</strong>');

// #region outside plain
// The same signals work without React: read them, observe them and write them.
const stop = itemCount.subscribe((count) => console.log(`${count} items`));
addToCart('Grinder', 60); // logs "4 items"
console.log(total()); // 82
stop(); // unsubscribe
// #endregion

assert.equal(renderToString(<CartBadge />), '<span class="badge">4 items</span>');
assert.equal(renderToString(<CartTotal currency="EUR" />), '<strong>EUR 82.00</strong>');
assert.equal(renderToString(<QuantityPicker />), '<button type="button">Quantity: 1</button>');
