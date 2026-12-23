import { createInjector } from '@joinbud/di';
import { RouterOutlet, RouterProvider, useRoute } from '@joinbud/react/router';
import { createNavigation, createRouteMatcher, defineRoutes } from '@joinbud/router';
import { useEffect, useState } from 'react';
import { Action, Badge, Columns, Output, Panel } from '../kit';

function ShopLayout() {
  return (
    <Panel title="ShopLayout" aside={<Badge>shop</Badge>}>
      <Columns>
        <Slot name="main outlet">
          <RouterOutlet />
        </Slot>
        <Slot name="drawer outlet">
          <RouterOutlet name="drawer" fallback={<Panel title="Nothing open" dim />} />
        </Slot>
      </Columns>
    </Panel>
  );
}
function Slot({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <div className="grid content-start gap-1 rounded-lg border border-dashed p-2">
      <span className="text-xs text-fd-muted-foreground">{name}</span>
      {children}
    </div>
  );
}
function ProductPage() {
  const { params } = useRoute().match;
  const [quantity, setQuantity] = useState(1);
  return (
    <Panel title={`ProductPage: ${params.productId}`} tone="on" aside={<Badge>product</Badge>}>
      <div className="flex flex-wrap items-center gap-2 text-sm tabular-nums">
        Quantity: {quantity}
        <Action onClick={() => setQuantity(quantity + 1)}>Add one</Action>
      </div>
      <Slot name="main outlet of product">
        <RouterOutlet />
      </Slot>
    </Panel>
  );
}
const page = (title: string, id: string) => () => (
  <Panel title={title} tone="info" aside={<Badge>{id}</Badge>} />
);

const routes = defineRoutes([
  {
    id: 'shop',
    path: '',
    component: ShopLayout,
    children: [
      {
        id: 'product',
        path: 'products/:productId',
        component: ProductPage,
        children: [
          { id: 'details', path: '', component: page('ProductDetails', 'details') },
          { id: 'reviews', path: 'reviews', component: page('ProductReviews', 'reviews') },
        ],
      },
      { id: 'cart', path: 'cart', outlet: 'drawer', component: page('CartDrawer', 'cart') },
    ],
  },
]);
const matcher = createRouteMatcher(routes, { rootId: 'outlets-demo' });

async function start() {
  const app = createInjector();
  const navigation = createNavigation(matcher, { injector: app });
  await navigation.navigate('/products/desk-lamp');
  const toggleCart = async () => {
    const plan = navigation.current()?.plan;
    const shop = plan?.get('shop');
    if (!plan || !shop) return;
    await navigation.navigate(
      await matcher.outletHref(plan, shop, 'drawer', plan.get('cart') ? null : ['cart']),
    );
  };
  return {
    navigation,
    toggleCart,
    dispose() {
      navigation.dispose();
      app.dispose();
    },
  };
}

export default function RoutingOutlets() {
  const [shop, setShop] = useState<Awaited<ReturnType<typeof start>>>();
  const [url, setUrl] = useState('/products/desk-lamp');

  useEffect(() => {
    let gone = false;
    const started = start();
    started.then((next) => {
      if (gone) return;
      setShop(next);
      next.navigation.subscribe(() => setUrl(next.navigation.current()?.plan.href ?? ''));
    });
    return () => {
      gone = true;
      started.then((next) => next.dispose());
    };
  }, []);

  if (!shop) return null;
  const open = (href: string) => () => void shop.navigation.navigate(href);
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap gap-2">
        <Action onClick={shop.toggleCart}>Open or close the cart</Action>
        <Action onClick={open('/products/desk-lamp')}>Desk lamp</Action>
        <Action onClick={open('/products/desk-lamp/reviews')}>Desk lamp reviews</Action>
        <Action onClick={open('/products/oak-desk')}>Oak desk</Action>
      </div>
      <RouterProvider navigation={shop.navigation} focus={false} />
      <Output label="URL">{url}</Output>
    </div>
  );
}
