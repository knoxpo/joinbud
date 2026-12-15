/** Provide stores as services: an app-wide cart, a per-screen filter store, and a cart saved while its owner is active. */
import assert from 'node:assert/strict';
import { createInjector, inject, onActivate, service, token } from '@joinbud/di';
import { InjectionProvider, useInject, useSignalValue } from '@joinbud/react';
import { store } from '@joinbud/store';
import { renderToString } from 'react-dom/server';

// #region app-wide
// One cart for the whole application: `providedIn: 'root'`.
const cartService = service(
  () => {
    const cart = store({ skus: [] as readonly string[] });
    return {
      // Expose read-only views and actions, not the store itself.
      skus: cart.select((state) => state.skus),
      count: cart.select((state) => state.skus.length),
      add: (sku: string) => cart.patch((state) => ({ skus: [...state.skus, sku] })),
      clear: () => cart.patch({ skus: [] }),
    };
  },
  { name: 'Cart', providedIn: 'root' },
);
// #endregion

// #region per-screen
// One filter store per product list screen: the default, `providedIn: null`.
const productFilters = service(
  () => {
    const filters = store({ query: '', inStockOnly: false });
    return {
      state: filters.state,
      search: (query: string) => filters.patch({ query }),
      toggleStock: () => filters.patch((state) => ({ inStockOnly: !state.inStockOnly })),
    };
  },
  { name: 'ProductFilters' },
);
// #endregion

// #region screen-react react
// Each mounted ProductListScreen gets its own filters; every screen shares the cart.
const listProviders = [productFilters];

function FilterSummary() {
  const { state } = useInject(productFilters);
  const { count } = useInject(cartService);
  const filters = useSignalValue(state);
  const items = useSignalValue(count);
  return <p>{`Searching "${filters.query}", ${items} in cart`}</p>;
}

export function ProductListScreen() {
  return (
    <InjectionProvider providers={listProviders}>
      <FilterSummary />
    </InjectionProvider>
  );
}
// #endregion

// #region screen-plain plain
// Without React, a child injector stands for the screen.
const app = createInjector();
const firstList = app.createChild({ providers: [productFilters] });
const secondList = app.createChild({ providers: [productFilters] });

firstList.get(productFilters).search('desk');
console.log(secondList.get(productFilters).state().query); // '' : its own store
console.log(firstList.get(cartService) === secondList.get(cartService)); // true: shared
// #endregion

// #region persist
// Where the saved cart lives. Provide localStorage in the browser, or a fake in tests.
interface CartStorage {
  read(): string | null;
  write(value: string): void;
}
const CartStorage = token<CartStorage>('CartStorage');

const savedCart = service(
  () => {
    const storage = inject(CartStorage);
    const cart = store<{ skus: readonly string[] }>(JSON.parse(storage.read() ?? '{"skus":[]}'));
    // Save only while the owner is active. The cleanup stops saving.
    onActivate(() => cart.state.subscribe((state) => storage.write(JSON.stringify(state))));
    return {
      state: cart.state,
      add: (sku: string) => cart.patch((s) => ({ skus: [...s.skus, sku] })),
    };
  },
  { name: 'SavedCart', providedIn: 'root' },
);
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
const root = createInjector();
const cart = root.get(cartService);
cart.add('DESK-01');
assert.deepEqual(cart.skus(), ['DESK-01']);
assert.equal(cart.count(), 1);
cart.clear();
assert.equal(cart.count(), 0);
root.dispose();

assert.equal(secondList.get(productFilters).state().query, '');
assert.equal(firstList.get(productFilters).state().query, 'desk');
assert.equal(firstList.get(cartService), secondList.get(cartService));
assert.throws(() => app.get(productFilters), /Missing provider/);
firstList.get(productFilters).toggleStock();
assert.equal(firstList.get(productFilters).state().inStockOnly, true);
app.dispose();

assert.equal(renderToString(<ProductListScreen />), '<p>Searching &quot;&quot;, 0 in cart</p>');

let saved: string | null = '{"skus":["LAMP-02"]}';
const persisted = createInjector({
  providers: [
    { provide: CartStorage, useValue: { read: () => saved, write: (v: string) => (saved = v) } },
  ],
});
const restored = persisted.get(savedCart);
assert.deepEqual(restored.state().skus, ['LAMP-02']);
restored.add('DESK-01'); // not active yet: not saved
assert.equal(saved, '{"skus":["LAMP-02"]}');
persisted.activate();
restored.add('CHAIR-03');
assert.equal(saved, '{"skus":["LAMP-02","DESK-01","CHAIR-03"]}');
persisted.deactivate();
restored.add('MAT-04');
assert.equal(saved, '{"skus":["LAMP-02","DESK-01","CHAIR-03"]}');
persisted.dispose();
