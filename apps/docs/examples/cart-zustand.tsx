/** The same cart built with Zustand: one module-level store read through selectors. */
import assert from 'node:assert/strict';
import { renderToString } from 'react-dom/server';
import { create } from 'zustand';

// #region state
interface CartItem {
  name: string;
  price: number;
  quantity: number;
}

interface CartState {
  items: CartItem[];
  add: (name: string, price: number) => void;
}

// One store for the whole module. Server rendering and tests that need a fresh cart
// per request use createStore with a React context instead.
export const useCartStore = create<CartState>()((set) => ({
  items: [
    { name: 'Coffee beans', price: 14, quantity: 1 },
    { name: 'Filter papers', price: 4, quantity: 2 },
  ],
  add: (name, price) => set((state) => ({ items: [...state.items, { name, price, quantity: 1 }] })),
}));

// Derived values are selectors, recalculated on every store change.
const selectCount = (state: CartState) => state.items.reduce((sum, item) => sum + item.quantity, 0);
const selectTotal = (state: CartState) =>
  state.items.reduce((sum, item) => sum + item.price * item.quantity, 0);
// #endregion

// #region components
export function CartBadge() {
  // Re-renders only when the selected number changes.
  const count = useCartStore(selectCount);
  return <span className="badge">{`${count} items`}</span>;
}

export function CartTotal() {
  const total = useCartStore(selectTotal);
  return <strong>{`EUR ${total.toFixed(2)}`}</strong>;
}

export function AddGrinder() {
  const add = useCartStore((state) => state.add);
  return (
    <button type="button" onClick={() => add('Grinder', 60)}>
      Add grinder
    </button>
  );
}

export function App() {
  // No provider: the store is a module singleton.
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
// Server rendering always uses the store's initial state, so check the store itself.
useCartStore.getState().add('Grinder', 60);
assert.equal(selectCount(useCartStore.getState()), 4);
assert.equal(selectTotal(useCartStore.getState()), 82);
