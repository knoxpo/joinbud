/** Define a shopping cart store with state, derived values and actions, and update it immutably. */
import assert from 'node:assert/strict';
import { store } from '@joinbud/store';

// #region define
interface CartLine {
  sku: string;
  quantity: number;
  unitPrice: number;
}
interface Cart {
  lines: readonly CartLine[];
  coupon: string | null;
}

// State: one plain object, published as frozen snapshots.
const cart = store<Cart>({ lines: [], coupon: null });

// Derived values: cached selections that update when the state changes.
const itemCount = cart.select((state) => state.lines.reduce((n, line) => n + line.quantity, 0));
const subtotal = cart.select((state) =>
  state.lines.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0),
);

// Actions: named functions that describe each change.
function addLine(line: CartLine) {
  cart.patch((state) => ({ lines: [...state.lines, line] }));
}
function applyCoupon(code: string) {
  cart.patch({ coupon: code });
}

addLine({ sku: 'DESK-01', quantity: 1, unitPrice: 480 });
applyCoupon('SPRING');
console.log(itemCount(), subtotal()); // 1 480
// #endregion

// #region patch
interface Checkout {
  step: 'address' | 'payment' | 'review';
  address: { city: string; postcode: string };
}
const checkout = store<Checkout>({
  step: 'address',
  address: { city: '', postcode: '' },
});

const before = checkout.state();
// An object writes the keys you name; the others keep their references.
checkout.patch({ step: 'payment' });
console.log(checkout.state().address === before.address); // true

// A function receives the current snapshot, for changes that depend on it.
checkout.patch((state) => ({ address: { ...state.address, city: 'Lisbon' } }));

// Writing a value that is already there publishes nothing.
const current = checkout.state();
checkout.patch({ step: 'payment' });
console.log(checkout.state() === current); // true
// #endregion

// #region nested
interface Preferences {
  currency: string;
  shipping: { express: boolean; giftWrap: boolean };
}
const preferences = store<Preferences>({
  currency: 'EUR',
  shipping: { express: false, giftWrap: false },
});

// Wrong: snapshots are frozen only at the top level. This mutation
// changes the object in place, so nothing is notified.
// preferences.state().shipping.express = true;

// Right: replace the nested object with a copy.
preferences.patch((state) => ({ shipping: { ...state.shipping, express: true } }));
console.log(preferences.state().shipping.express); // true
// #endregion

// #region action
interface Order {
  lines: readonly string[];
  total: number;
}
const order = store<Order>({ lines: [], total: 0 });
const summary = order.select((state) => `${state.lines.length} items, €${state.total}`);

const seen: string[] = [];
summary.subscribe((text) => seen.push(text));

// action() batches the patches: subscribers see one change, not two.
order.action(() => {
  order.patch((state) => ({ lines: [...state.lines, 'Desk lamp'] }));
  order.patch((state) => ({ total: state.total + 65 }));
});
console.log(seen); // ['1 items, €65']
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
assert.equal(itemCount(), 1);
assert.equal(subtotal(), 480);
assert.equal(cart.state().coupon, 'SPRING');
assert.equal(Object.isFrozen(cart.state()), true);
assert.throws(() => store([] as unknown as object), /plain object model/);

assert.equal(checkout.state().step, 'payment');
assert.equal(checkout.state().address.city, 'Lisbon');
assert.equal(checkout.state(), current);

assert.equal(preferences.state().shipping.express, true);
assert.equal(preferences.state().currency, 'EUR');

assert.deepEqual(seen, ['1 items, €65']);
assert.equal(order.state().total, 65);
