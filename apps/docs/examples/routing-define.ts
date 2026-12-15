/** Declare a shop's route tree with a root layout, nested pages, parameters, a redirect and a not-found page. */
import assert from 'node:assert/strict';
import { createInjector } from '@joinbud/di';
import {
  createNavigation,
  createRouteMatcher,
  defineRoutes,
  type RouteMatchFor,
} from '@joinbud/router';

// #region tree
// The root route has an empty path, so it matches every URL and can render the app's layout.
const routes = defineRoutes([
  {
    id: 'app',
    path: '',
    component: 'AppLayout', // normally a React component
    children: [
      { id: 'home', path: '', component: 'HomePage' }, // the index page at '/'
      { id: 'products', path: 'products', component: 'ProductList' },
      {
        id: 'product',
        path: 'products/:productId',
        component: 'ProductPage',
        // Nested routes: the product page renders one of these in its own outlet.
        children: [
          { id: 'product.details', path: '', component: 'ProductDetails' },
          { id: 'product.reviews', path: 'reviews', component: 'ProductReviews' },
        ],
      },
      { id: 'catalog', path: 'catalog', redirectTo: '/products' }, // an old URL
      { id: 'not-found', path: '**', component: 'NotFound' }, // tried last
    ],
  },
]);
// #endregion

// #region match
const matcher = createRouteMatcher(routes, { rootId: 'shop' });

// One URL activates a whole branch: the root, the product page and its reviews.
const plan = await matcher.recognize('/products/desk-lamp/reviews');
plan.matches.map((match) => match.route.id); // ['app', 'product', 'product.reviews']

// Children inherit their ancestors' parameters.
plan.get('product.reviews')?.params.productId; // 'desk-lamp'
// #endregion

// #region typed
// Links name a route id. TypeScript knows which params each id needs.
const reviewsHref = await matcher.href({
  routeId: 'product.reviews',
  params: { productId: 'desk-lamp' },
}); // '/products/desk-lamp/reviews'

// A route-specific match type, handy for helpers that take one route's match.
type ReviewsMatch = RouteMatchFor<typeof routes, 'product.reviews'>;
const productOf = (match: ReviewsMatch) => match.params.productId;
// #endregion

// #region redirect
const app = createInjector();
const navigation = createNavigation(matcher, { injector: app });

// A redirect route returns an outcome; your code decides whether to follow it.
const moved = await navigation.navigate('/catalog'); // { status: 'redirect', href: '/products' }

// Or let the navigation follow up to N redirects itself.
const followed = await navigation.navigate('/catalog', { maxRedirects: 1 });
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
try {
  assert.deepEqual(
    plan.matches.map((match) => match.route.id),
    ['app', 'product', 'product.reviews'],
  );
  assert.equal(reviewsHref, '/products/desk-lamp/reviews');
  const reviews = plan.get('product.reviews');
  assert(reviews);
  assert.equal(productOf(reviews), 'desk-lamp');

  // The empty-path index child matches the bare product URL.
  const details = await matcher.recognize('/products/desk-lamp');
  assert.deepEqual(
    details.matches.map((match) => match.route.id),
    ['app', 'product', 'product.details'],
  );
  const home = await matcher.recognize('/');
  assert.deepEqual(
    home.matches.map((match) => match.route.id),
    ['app', 'home'],
  );

  // Declaration order wins: '/products' matches the list, an unknown URL the wildcard.
  const missing = await matcher.recognize('/no/such/page');
  assert.deepEqual(
    missing.matches.map((match) => match.route.id),
    ['app', 'not-found'],
  );

  assert.deepEqual(moved, { status: 'redirect', href: '/products' });
  assert(followed.status === 'committed');
  assert.equal(followed.snapshot.plan.href, '/products');
} finally {
  navigation.dispose();
  app.dispose();
}
