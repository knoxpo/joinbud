/** Start a shop in the browser with one root injector, a navigation on browser history and a React root. */
import assert from 'node:assert/strict';
import { createInjector, injectable, serviceOf } from '@joinbud/di';
import { useInject, useSignalValue } from '@joinbud/react';
import { RouterOutlet, RouterProvider, useRoute } from '@joinbud/react/router';
import {
  createBrowserLocation,
  createMemoryLocation,
  createNavigation,
  createRouteMatcher,
  defineRoutes,
} from '@joinbud/router';
import { signal } from '@joinbud/signals';
import { createRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';

// #region routes
// One cart for the whole app: `providedIn: 'root'` binds it to the root injector.
@injectable({ providedIn: 'root' })
function createCart() {
  return { items: signal(0) };
}
const cart = serviceOf(createCart);

function Shop() {
  const items = useSignalValue(useInject(cart).items);
  return (
    <main>
      <p>{`Cart: ${items}`}</p>
      <RouterOutlet />
    </main>
  );
}

function ProductPage() {
  return <h1>{String(useRoute().data.name)}</h1>;
}

const routes = defineRoutes([
  {
    id: 'shop',
    path: '',
    component: Shop,
    children: [
      {
        id: 'product',
        path: 'products/:productId',
        component: ProductPage,
        // In the browser, the resolver calls your public API.
        resolve: {
          name: async (ctx) => {
            const url = `/api/products/${ctx.route.params.productId}`;
            const response = await fetch(url, { signal: ctx.abortSignal });
            return ((await response.json()) as { name: string }).name;
          },
        },
      },
    ],
  },
]);
const matcher = createRouteMatcher(routes, { rootId: 'shop' });
// #endregion

// #region mount
// The browser entry: runs once, when the page's script loads.
if (typeof document !== 'undefined') {
  const app = createInjector();
  app.activate(); // this is the browser, so services may start timers and listeners

  const location = createBrowserLocation(window, 'shop');
  const navigation = createNavigation(matcher, { injector: app, location });
  // The first page waits for its resolvers. Until then, #root is empty.
  await navigation.navigate(location.current().href, { history: 'replace' });

  const container = document.getElementById('root');
  if (!container) throw new Error('Missing #root element');
  createRoot(container).render(<RouterProvider navigation={navigation} location={location} />);
}
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
const requested: string[] = [];
globalThis.fetch = (async (url: string) => {
  requested.push(url);
  return Response.json({ name: 'Desk lamp' });
}) as unknown as typeof fetch;

const app = createInjector();
const memory = createMemoryLocation('/products/desk-lamp');
const navigation = createNavigation(matcher, { injector: app, location: memory });
try {
  const result = await navigation.navigate(memory.current().href, { history: 'replace' });
  assert.equal(result.status, 'committed');
  assert.deepEqual(requested, ['/api/products/desk-lamp']);
  assert.equal(
    renderToString(<RouterProvider navigation={navigation} />),
    '<main><p>Cart: 0</p><h1>Desk lamp</h1></main>',
  );
} finally {
  navigation.dispose();
  app.dispose();
}
