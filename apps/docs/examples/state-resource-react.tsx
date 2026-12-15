/** Show a product list resource in React with loading, error and refreshing states, or drive it without React. */
import assert from 'node:assert/strict';
import { createInjector, onActivate, onDispose, service } from '@joinbud/di';
import { InjectionProvider, useInject, useSignalValue } from '@joinbud/react';
import { resource } from '@joinbud/resource';
import { signal } from '@joinbud/signals';
import { renderToString } from 'react-dom/server';

// #region service
// The screen's service owns the parameters and the resource.
const productList = service(
  () => {
    const category = signal('desks');
    const products = resource({
      params: category,
      loader: async ({ params }) => [`${params}: Standing desk`, `${params}: Corner desk`],
    });
    onActivate(() => {
      products.activate();
      return products.deactivate;
    });
    onDispose(products.dispose);
    return { category, products };
  },
  { name: 'ProductList' },
);
// #endregion

// #region view-react react
function ProductList() {
  const { products } = useInject(productList);
  // Subscribe to each signal you render.
  const items = useSignalValue(products.value);
  const status = useSignalValue(products.status);
  if (!items) return <p>{status === 'error' ? 'Could not load products' : 'Loading…'}</p>;
  return (
    <ul aria-busy={status === 'refreshing'}>
      {items.map((item) => (
        <li key={item}>{item}</li>
      ))}
    </ul>
  );
}

// Listing the service here gives each mounted screen its own list.
// The provider activates it after React commits, which starts the load.
const screenProviders = [productList];
export function ProductScreen() {
  return (
    <InjectionProvider providers={screenProviders}>
      <ProductList />
    </InjectionProvider>
  );
}
// #endregion

// #region view-plain plain
// Without React, a child injector plays the part of the screen.
const app = createInjector();
const screen = app.createChild({ providers: [productList] });
const { category, products } = screen.get(productList);
screen.activate(); // starts the load
category.set('chairs'); // loads again, keeping the desks on screen meanwhile
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
// Server rendering never activates the provider, so nothing loads.
assert.equal(renderToString(<ProductScreen />), '<p>Loading…</p>');
await new Promise((resolve) => setTimeout(resolve, 0));
assert.deepEqual(products.value(), ['chairs: Standing desk', 'chairs: Corner desk']);
screen.dispose();
app.dispose();
assert.throws(() => products.activate(), /disposed/);
