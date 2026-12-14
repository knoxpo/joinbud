/** A small cart built with plain React: useState for the data and context to share it. */
import assert from 'node:assert/strict';
import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from 'react';
import { renderToString } from 'react-dom/server';

// #region state
interface CartItem {
  name: string;
  price: number;
  quantity: number;
}

interface Cart {
  items: CartItem[];
  add: (name: string, price: number) => void;
}

const CartContext = createContext<Cart | null>(null);

export function CartProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<CartItem[]>([
    { name: 'Coffee beans', price: 14, quantity: 1 },
    { name: 'Filter papers', price: 4, quantity: 2 },
  ]);
  // Memoize the callback and the context value, or every consumer re-renders
  // whenever the provider does.
  const add = useCallback(
    (name: string, price: number) => setItems((list) => [...list, { name, price, quantity: 1 }]),
    [],
  );
  const cart = useMemo(() => ({ items, add }), [items, add]);
  return <CartContext.Provider value={cart}>{children}</CartContext.Provider>;
}

function useCart() {
  const cart = useContext(CartContext);
  if (!cart) throw new Error('Wrap the app in <CartProvider>');
  return cart;
}
// #endregion

// #region components
export function CartBadge() {
  // Every context consumer re-renders on any cart change, even if the count is the same.
  const { items } = useCart();
  const count = items.reduce((sum, item) => sum + item.quantity, 0);
  return <span className="badge">{`${count} items`}</span>;
}

export function CartTotal() {
  const { items } = useCart();
  const total = useMemo(
    () => items.reduce((sum, item) => sum + item.price * item.quantity, 0),
    [items],
  );
  return <strong>{`EUR ${total.toFixed(2)}`}</strong>;
}

export function AddGrinder() {
  const { add } = useCart();
  return (
    <button type="button" onClick={() => add('Grinder', 60)}>
      Add grinder
    </button>
  );
}

export function App() {
  return (
    <CartProvider>
      <CartBadge />
      <CartTotal />
      <AddGrinder />
    </CartProvider>
  );
}
// #endregion

// Verification: CI renders the app on the server and checks the output.
assert.equal(
  renderToString(<App />),
  '<span class="badge">3 items</span><strong>EUR 22.00</strong><button type="button">Add grinder</button>',
);
