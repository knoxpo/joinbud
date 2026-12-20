/** The same cart with Preact Signals: module-level signals and cached computed values. */
import assert from 'node:assert/strict';
import { computed, type ReadonlySignal, signal } from '@preact/signals-core';
import { useCallback, useSyncExternalStore } from 'react';
import { renderToString } from 'react-dom/server';

// #region state
interface CartItem {
  name: string;
  price: number;
  quantity: number;
}

// One set of signals for the whole module, like the Zustand store. A fresh cart per
// request or test needs your own factory and React context.
export const items = signal<CartItem[]>([
  { name: 'Coffee beans', price: 14, quantity: 1 },
  { name: 'Filter papers', price: 4, quantity: 2 },
]);

// Computed values are cached and recalculate only when items changes.
export const count = computed(() => items.value.reduce((sum, item) => sum + item.quantity, 0));
export const total = computed(() =>
  items.value.reduce((sum, item) => sum + item.price * item.quantity, 0),
);

export function add(name: string, price: number) {
  items.value = [...items.value, { name, price, quantity: 1 }];
}
// #endregion

// #region components
// Subscribe a component to one signal. @preact/signals-react does this for you with
// useSignals() or its Babel transform.
function useValue<T>(source: ReadonlySignal<T>): T {
  const subscribe = useCallback((onChange: () => void) => source.subscribe(onChange), [source]);
  return useSyncExternalStore(
    subscribe,
    () => source.value,
    () => source.value,
  );
}

export function CartBadge() {
  // Re-renders only when count changes.
  const value = useValue(count);
  return <span className="badge">{`${value} items`}</span>;
}

export function CartTotal() {
  const value = useValue(total);
  return <strong>{`EUR ${value.toFixed(2)}`}</strong>;
}

export function AddGrinder() {
  return (
    <button type="button" onClick={() => add('Grinder', 60)}>
      Add grinder
    </button>
  );
}

export function App() {
  // No provider: the signals are module singletons.
  return (
    <>
      <CartBadge />
      <CartTotal />
      <AddGrinder />
    </>
  );
}
// #endregion

// Verification: CI renders the app on the server and checks the output.
assert.equal(
  renderToString(<App />),
  '<span class="badge">3 items</span><strong>EUR 22.00</strong><button type="button">Add grinder</button>',
);
add('Grinder', 60);
assert.equal(count.value, 4);
assert.equal(total.value, 82);
