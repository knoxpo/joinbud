/** Declare a small product catalog's routes and render the matched page with React. */
import assert from 'node:assert/strict';
import { createInjector } from '@joinbud/di';
import { RouterLink, RouterOutlet, RouterProvider, useRoute } from '@joinbud/react/router';
import { createNavigation, createRouteMatcher, defineRoutes } from '@joinbud/router';
import { renderToString } from 'react-dom/server';

// #region components
// A layout decides where its active child appears by rendering <RouterOutlet />.
function Shop() {
  return (
    <main>
      <nav>
        {/* A real <a href>: works in server HTML, new tabs and with the keyboard. */}
        <RouterLink href="/products">All products</RouterLink>
      </nav>
      <RouterOutlet />
    </main>
  );
}

function ProductList() {
  return <h1>Products</h1>;
}

function ProductPage() {
  // useRoute() gives the active route's params, resolved data and injector.
  const { productId } = useRoute().match.params;
  return <h1>{`Product ${productId}`}</h1>;
}
// #endregion

// #region routes
// Every route has a stable id; links and guards refer to the id, not the path.
const routes = defineRoutes([
  {
    id: 'shop',
    path: '',
    component: Shop,
    children: [
      { id: 'products', path: 'products', component: ProductList },
      { id: 'product', path: 'products/:productId', component: ProductPage },
    ],
  },
]);
// #endregion

// #region render
// One matcher and one navigation per application mount (or per server request).
const matcher = createRouteMatcher(routes, { rootId: 'shop' });
const app = createInjector();
const navigation = createNavigation(matcher, { injector: app });

// Navigate by id: TypeScript checks the route id and the params it needs.
await navigation.navigate({ routeId: 'product', params: { productId: 'desk-lamp' } });

export function App() {
  // With no children, the provider renders the top-level outlet.
  return <RouterProvider navigation={navigation} />;
}
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
try {
  assert.equal(
    renderToString(<App />),
    '<main><nav><a href="/products">All products</a></nav><h1>Product desk-lamp</h1></main>',
  );
  await navigation.navigate('/products');
  assert.equal(
    renderToString(<App />),
    '<main><nav><a aria-current="page" href="/products">All products</a></nav><h1>Products</h1></main>',
  );
} finally {
  navigation.dispose();
  app.dispose();
}
