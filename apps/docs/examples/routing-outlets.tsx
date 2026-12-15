/** Render a shop's pages in the main outlet and open a cart drawer in a named outlet beside them. */
import assert from 'node:assert/strict';
import { createInjector } from '@joinbud/di';
import { RouterLink, RouterOutlet, RouterProvider, useRoute } from '@joinbud/react/router';
import { createNavigation, createRouteMatcher, defineRoutes } from '@joinbud/router';
import { renderToString } from 'react-dom/server';

// #region layout
// The root layout has two outlets: the main one, and a named 'drawer' outlet.
function ShopLayout() {
  return (
    <div>
      <main>
        <RouterOutlet />
      </main>
      <aside>
        <RouterOutlet name="drawer" fallback={<p>Cart closed</p>} />
      </aside>
    </div>
  );
}

function ProductPage() {
  return <h1>{`Product ${useRoute().match.params.productId}`}</h1>;
}

function CartDrawer() {
  return <h2>Your cart</h2>;
}
// #endregion

// #region routes
const routes = defineRoutes([
  {
    id: 'shop',
    path: '',
    component: ShopLayout,
    children: [
      { id: 'product', path: 'products/:productId', component: ProductPage },
      // `outlet` places this route in the parent's 'drawer' outlet, not the main one.
      { id: 'cart', path: 'cart', outlet: 'drawer', component: CartDrawer },
    ],
  },
]);
// #endregion

// #region open
const matcher = createRouteMatcher(routes, { rootId: 'shop' });
const app = createInjector();
const navigation = createNavigation(matcher, { injector: app });
const page = await navigation.navigate('/products/desk-lamp');

// Open the cart beside the current page. The owner is the route that renders the outlet.
let withCart = '/products/desk-lamp';
if (page.status === 'committed') {
  const { plan } = page.snapshot;
  const shop = plan.get('shop');
  if (shop) withCart = await matcher.outletHref(plan, shop, 'drawer', ['cart']);
}

export function CartButton() {
  // The main page stays as it is; only the drawer changes.
  return <RouterLink href={withCart}>Open cart</RouterLink>;
}
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
try {
  const html = () => renderToString(<RouterProvider navigation={navigation} />);
  assert.equal(
    html(),
    '<div><main><h1>Product desk-lamp</h1></main><aside><p>Cart closed</p></aside></div>',
  );
  assert.match(withCart, /^\/products\/desk-lamp\?__jb_outlet=/);
  const before = navigation.current()?.plan.get('product')?.instanceKey;
  const opened = await navigation.navigate(withCart);
  assert(opened.status === 'committed');
  assert.equal(opened.snapshot.plan.get('product')?.instanceKey, before);
  assert.equal(
    html(),
    '<div><main><h1>Product desk-lamp</h1></main><aside><h2>Your cart</h2></aside></div>',
  );
  // Closing the drawer gives back the plain product URL.
  const openShop = opened.snapshot.plan.get('shop');
  assert(openShop);
  assert.equal(
    await matcher.outletHref(opened.snapshot.plan, openShop, 'drawer', null),
    '/products/desk-lamp',
  );
  assert.ok(
    renderToString(
      <RouterProvider navigation={navigation}>
        <CartButton />
      </RouterProvider>,
    ),
  );
} finally {
  navigation.dispose();
  app.dispose();
}
