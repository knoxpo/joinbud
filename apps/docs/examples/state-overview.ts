/** Connect a filter store, a product list resource and an HTTP client in one catalogue service. */
import assert from 'node:assert/strict';
import { createInjector, onActivate, onDispose, service } from '@joinbud/di';
import { createHttpClient } from '@joinbud/http';
import { resource } from '@joinbud/resource';
import { store } from '@joinbud/store';

// #region connect
interface Product {
  id: number;
  name: string;
}

const catalogue = service(
  () => {
    // HTTP client: does the fetching. (The fake transport keeps this example offline.)
    const http = createHttpClient({
      baseUrl: 'https://shop.example/api/',
      fetch: async (request) =>
        Response.json([{ id: 1, name: `Result for ${new URL(request.url).search}` }]),
    });

    // Store: client state you own. The user changes it directly.
    const filters = store({ query: 'desk', inStockOnly: true });

    // Resource: server data you fetch. It reads the store, so a filter change reloads it.
    const products = resource({
      params: () => filters.state(),
      loader: ({ params, abortSignal }) =>
        http.request(`products?q=${encodeURIComponent(params.query)}&stock=${params.inStockOnly}`, {
          signal: abortSignal,
          decode: async (response) => (await response.json()) as Product[],
        }),
    });

    onActivate(() => {
      products.activate();
      return products.deactivate;
    });
    onDispose(products.dispose);
    return { filters, products };
  },
  { name: 'Catalogue', providedIn: 'root' },
);
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const app = createInjector();
const { filters, products } = app.get(catalogue);
assert.equal(products.status(), 'idle');
app.activate();
await settle();
assert.equal(products.value()?.[0].name, 'Result for ?q=desk&stock=true');
filters.patch({ query: 'lamp' });
assert.equal(products.status(), 'refreshing');
await settle();
assert.equal(products.value()?.[0].name, 'Result for ?q=lamp&stock=true');
app.dispose();
