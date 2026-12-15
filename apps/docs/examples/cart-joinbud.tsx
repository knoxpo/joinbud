/** The same cart built with Joinbud: a service holding signals and computed values. */
import assert from 'node:assert/strict';
import { createInjector, service } from '@joinbud/di';
import { InjectionProvider, useInject, useSignalValue } from '@joinbud/react';
import { computed, signal } from '@joinbud/signals';
import { renderToString } from 'react-dom/server';

// #region state
interface CartItem {
  name: string;
  price: number;
  quantity: number;
}

// A service is created by the injector that owns it, so each app, server request
// or test gets its own cart without extra wiring.
export const cart = service(
  () => {
    const items = signal<CartItem[]>([
      { name: 'Coffee beans', price: 14, quantity: 1 },
      { name: 'Filter papers', price: 4, quantity: 2 },
    ]);
    return {
      items,
      // Computed values are cached and recalculate only when `items` changes.
      count: computed(() => items().reduce((sum, item) => sum + item.quantity, 0)),
      total: computed(() => items().reduce((sum, item) => sum + item.price * item.quantity, 0)),
      add: (name: string, price: number) =>
        items.update((list) => [...list, { name, price, quantity: 1 }]),
    };
  },
  { name: 'Cart', providedIn: 'root' },
);
// #endregion

// #region components react
export function CartBadge() {
  // Subscribes to one computed value: re-renders only when the count changes.
  const count = useSignalValue(useInject(cart).count);
  return <span className="badge">{`${count} items`}</span>;
}

export function CartTotal() {
  const total = useSignalValue(useInject(cart).total);
  return <strong>{`EUR ${total.toFixed(2)}`}</strong>;
}

export function AddGrinder() {
  const { add } = useInject(cart);
  return (
    <button type="button" onClick={() => add('Grinder', 60)}>
      Add grinder
    </button>
  );
}

export function App() {
  // The root injector creates the cart on first use and disposes it on unmount.
  return (
    <InjectionProvider>
      <CartBadge />
      <CartTotal />
      <AddGrinder />
    </InjectionProvider>
  );
}
// #endregion

// #region outside-react plain
// The same service works without React, which is how you test it.
const testApp = createInjector();
const testCart = testApp.get(cart);
testCart.add('Grinder', 60);
console.log(testCart.count(), testCart.total()); // 4 82
testApp.dispose();
// #endregion

// Verification: CI renders the app on the server and checks the output.
assert.equal(
  renderToString(<App />),
  '<span class="badge">3 items</span><strong>EUR 22.00</strong><button type="button">Add grinder</button>',
);
assert.equal(testCart.count(), 4);
assert.equal(testCart.total(), 82);
