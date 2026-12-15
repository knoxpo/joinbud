/** Render a shop's product route on the server, stream it with its approved route data and hydrate the router in the browser. */
import assert from 'node:assert/strict';
import { createInjector } from '@joinbud/di';
import { RouterProvider, useRoute } from '@joinbud/react/router';
import {
  createBrowserLocation,
  createMemoryLocation,
  createNavigation,
  createRouteDataLoader,
  createRouteMatcher,
  defineRoutes,
  type Navigation,
  readRouteTransfer,
  serializeRouteTransfer,
} from '@joinbud/router';
import { prepareRouteDocument, type RouteServerOptions } from '@joinbud/router/server';
import { createRequestScope, renderRequestStream } from '@joinbud/ssr/server';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';

// #region shared
// Shared by both bundles. On the server, data comes from the resolver; in the
// browser, from the transfer. Both must have the same shape.
interface ProductView {
  name: string;
  price: string;
}
function ProductPage() {
  const product = useRoute().data.product as ProductView;
  return <h1>{`${product.name}: ${product.price}`}</h1>;
}
const GENERATION = 'build-12'; // changes with each deploy
// #endregion

// #region server-routes
// Server bundle. The database record includes a field the browser must not see.
const db = {
  async findProduct(id: string) {
    return { id, name: 'Desk lamp', cents: 4999, supplierCost: 2100 };
  },
};

const serverRoutes = defineRoutes([
  {
    id: 'product',
    path: 'products/:productId',
    component: ProductPage,
    resolve: {
      // The resolver turns the private record into the public view the page renders.
      product: async (ctx): Promise<ProductView> => {
        const record = await db.findProduct(ctx.route.params.productId);
        return { name: record.name, price: `€${(record.cents / 100).toFixed(2)}` };
      },
    },
  },
]);
const serverOptions: RouteServerOptions = {
  generation: GENERATION,
  // Only selected fields are written into the page. The default selects none.
  selectData: (route) => {
    const { name, price } = route.data.product as ProductView;
    return { product: { name, price } };
  },
};
// #endregion

// #region document
function Page({
  navigation,
  state,
}: {
  navigation: Navigation<typeof serverRoutes>;
  state: string;
}) {
  return (
    <html lang="en">
      <body>
        <div id="root">
          <RouterProvider navigation={navigation} />
        </div>
        <script type="application/json" id="route-state">
          {state}
        </script>
        <script type="module" src="/assets/client.js" />
      </body>
    </html>
  );
}

async function handleDocument(request: Request) {
  const matcher = createRouteMatcher(serverRoutes, { rootId: 'shop' });
  const prepared = await prepareRouteDocument(request, matcher, serverOptions);
  if (prepared instanceof Response) return prepared; // 403, 404 or a 307 redirect

  // React does not escape script text: escape '<' so the JSON cannot end the element.
  const state = serializeRouteTransfer(prepared.transfer);
  // The request scope owns the stream. When it closes, release the route owners too.
  const scope = createRequestScope(request.signal);
  scope.signal.addEventListener('abort', () => prepared.close(), { once: true });
  const page = <Page navigation={prepared.navigation} state={state} />;
  const body = await renderRequestStream(scope, page);
  return new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8' } });
}
// #endregion

// #region client
// Browser bundle: the same paths and component, without server resolvers.
const clientRoutes = defineRoutes([
  { id: 'product', path: 'products/:productId', component: ProductPage },
]);

async function startClient(host: Window) {
  const matcher = createRouteMatcher(clientRoutes, { rootId: 'shop' });
  const app = createInjector();
  app.activate();
  const location = createBrowserLocation(host, 'shop');
  const loadData = createRouteDataLoader('/route-data', GENERATION); // later navigations
  const navigation = createNavigation(matcher, { injector: app, location, loadData });

  // Adopt the server's route data before the first render: no resolver runs again.
  const json = host.document.getElementById('route-state')?.textContent ?? 'null';
  await navigation.hydrate(
    readRouteTransfer(JSON.parse(json)),
    GENERATION,
    location.current().href,
  );

  const root = host.document.getElementById('root');
  if (root) hydrateRoot(root, <RouterProvider navigation={navigation} location={location} />);
}
if (typeof window !== 'undefined') await startClient(window);
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
const response = await handleDocument(new Request('https://shop.example.test/products/desk-lamp'));
assert.equal(response.status, 200);
const html = await response.text();
assert.match(html, /<div id="root"><h1>Desk lamp: €49.99<\/h1><\/div>/);
assert.doesNotMatch(html, /supplierCost|2100/, 'unselected fields stay on the server');

// The browser side, with in-memory history instead of window.
const json = /<script type="application\/json" id="route-state">(.*?)<\/script>/.exec(html)?.[1];
assert(json);
const clientMatcher = createRouteMatcher(clientRoutes, { rootId: 'shop' });
const browserRoot = createInjector();
const memory = createMemoryLocation('/products/desk-lamp');
const client = createNavigation(clientMatcher, { injector: browserRoot, location: memory });
try {
  const result = await client.hydrate(
    readRouteTransfer(JSON.parse(json)),
    GENERATION,
    '/products/desk-lamp',
  );
  assert.equal(result.status, 'committed');
  assert.equal(
    renderToString(<RouterProvider navigation={client} />),
    '<h1>Desk lamp: €49.99</h1>',
  );
} finally {
  client.dispose();
  browserRoot.dispose();
}

// An unknown route answers with a Response before anything renders.
assert.equal((await handleDocument(new Request('https://shop.example.test/cart'))).status, 404);
