/** Load a product before its page renders, share it with a nested reviews page and read it as route data. */
import assert from 'node:assert/strict';
import { createInjector, injectable, serviceOf } from '@joinbud/di';
import { RouterProvider, useRoute } from '@joinbud/react/router';
import { createNavigation, createRouteMatcher, defineRoutes, RouteError } from '@joinbud/router';
import { renderToString } from 'react-dom/server';

// #region resolve
interface Product {
  id: string;
  name: string;
}

// The app's product API. A real one would call fetch(url, { signal }).
@injectable({ providedIn: 'root' })
function createCatalog() {
  return {
    loads: 0,
    async find(id: string, signal: AbortSignal): Promise<Product> {
      signal.throwIfAborted();
      if (id === 'gone') throw new RouteError('record-not-found', 'product'); // 404 on the server
      this.loads++;
      return { id, name: id === 'desk-lamp' ? 'Desk lamp' : 'Oak desk' };
    },
  };
}
const catalog = serviceOf(createCatalog);

const routes = defineRoutes([
  {
    id: 'product',
    path: 'products/:productId',
    // Resolvers run after every guard passes. Their results become the route's `data`.
    resolve: {
      product: (ctx) => ctx.injector.get(catalog).find(ctx.route.params.productId, ctx.abortSignal),
    },
    children: [
      {
        id: 'reviews',
        path: 'reviews',
        // A child resolver starts once its parent's data is ready.
        resolve: { heading: (ctx) => `Reviews of ${(ctx.parentData.product as Product).name}` },
      },
    ],
  },
]);
// #endregion

// #region page react
// useRoute().data holds the nearest route's resolved values.
function ProductPage() {
  const product = useRoute().data.product as Product;
  return <h1>{product.name}</h1>;
}
// #endregion

// #region navigate
const app = createInjector();
const navigation = createNavigation(createRouteMatcher(routes, { rootId: 'shop' }), {
  injector: app,
});
const result = await navigation.navigate('/products/desk-lamp/reviews');
// #endregion

// #region read plain
// Outside React, read data from the committed snapshot. Routes are keyed by instance.
if (result.status === 'committed') {
  const { plan, routes: active } = result.snapshot;
  const key = plan.get('reviews')?.instanceKey ?? '';
  active.get(key)?.data.heading; // 'Reviews of Desk lamp'
}
// #endregion

// #region reuse
// Same product, different child page: the product route keeps its data, nothing reloads.
await navigation.navigate('/products/desk-lamp');
// A different product is a new route instance, so its resolver runs.
await navigation.navigate('/products/oak-desk');
// Ask for fresh data for the same URL, for example after the product was edited.
await navigation.navigate('/products/oak-desk', { revalidate: true });
// #endregion

// #region failure
// A resolver that throws rejects the navigation. The current page and its data stay.
try {
  await navigation.navigate('/products/gone');
} catch (error) {
  if (error instanceof RouteError) error.code; // 'record-not-found'
}
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
try {
  assert(result.status === 'committed');
  const frames = [...result.snapshot.routes.values()];
  assert.deepEqual(frames[0].data.product, { id: 'desk-lamp', name: 'Desk lamp' });
  assert.equal(frames[1].data.heading, 'Reviews of Desk lamp');
  // One load for desk-lamp, one for oak-desk, one forced by revalidate.
  assert.equal(app.get(catalog).loads, 3);
  assert.equal(navigation.current()?.plan.href, '/products/oak-desk');
  await assert.rejects(navigation.navigate('/products/gone'), /record-not-found/);
  assert.equal(navigation.current()?.plan.href, '/products/oak-desk');
  // Rendered by React, the page reads the same data.
  const rendered = createNavigation(
    createRouteMatcher(
      defineRoutes([{ ...routes[0], children: undefined, component: ProductPage }]),
      { rootId: 'render' },
    ),
    { injector: app },
  );
  await rendered.navigate('/products/desk-lamp');
  assert.equal(renderToString(<RouterProvider navigation={rendered} />), '<h1>Desk lamp</h1>');
  rendered.dispose();
} finally {
  navigation.dispose();
  app.dispose();
}
