import { createInjector, inject, onActivate, onDispose, service } from '@joinbud/di';
import { field, form } from '@joinbud/forms';
import {
  InjectionProvider,
  NativeRouteButton,
  NativeRouterProvider,
  NativeSubmitButton,
  RouterOutlet,
  useInject,
  useNativeField,
  useRoute,
  useSignalValue,
} from '@joinbud/native-joinbud';
import {
  createMemoryLocation,
  createNavigation,
  createRouteMatcher,
  defineRoutes,
} from '@joinbud/router';
import { signal } from '@joinbud/signals';
import { useEffect, useState } from 'react';

const orderSummary = service(() => ({ savedQuantity: signal(0), releasedDrafts: signal(0) }), {
  name: 'Order summary',
});

const orderDraft = service(
  () => {
    const summary = inject(orderSummary);
    const structure = field<number>();
    const model = form<typeof structure, number>({
      structure,
      initialValue: () => 1,
      mode: 'submit',
      schema: {
        '~standard': {
          version: 1,
          vendor: 'joinbud-native-fixture',
          validate: (value) =>
            typeof value === 'number' && value >= 2
              ? { value }
              : { issues: [{ message: 'Quantity must be at least 2' }] },
        },
      },
    });
    onActivate(() => {
      model.activate();
      return () => model.deactivate();
    });
    onDispose(() => {
      model.dispose();
      summary.releasedDrafts.set(summary.releasedDrafts.peek() + 1);
    });
    return model;
  },
  { name: 'Order draft' },
);

function OrderList() {
  return <strong>Orders overview</strong>;
}

function OrderDetail() {
  const { match } = useRoute();
  const summary = useInject(orderSummary);
  const draft = useInject(orderDraft);
  const quantity = useNativeField(draft);
  return (
    <div>
      <strong>Order {match.params.id}</strong>
      <p>Draft quantity {quantity.value}</p>
      <button
        type="button"
        disabled={quantity.disabled || quantity.readOnly}
        onClick={() => quantity.write(draft.value.peek() + 1)}
      >
        Add one
      </button>
      {quantity.messages.length > 0 && <p>{quantity.messages.join(' · ')}</p>}
      <NativeSubmitButton form={draft} save={(value) => summary.savedQuantity.set(value)}>
        Save order
      </NativeSubmitButton>
    </div>
  );
}

const routes = defineRoutes([
  { id: 'orders', path: '', component: OrderList },
  {
    id: 'order',
    path: 'orders/:id',
    component: OrderDetail,
    providers: [orderDraft],
    canDeactivate: [({ injector }) => !injector.get(orderDraft).modified.peek()],
  },
]);
const matcher = createRouteMatcher(routes, { rootId: 'joinbud-native-orders' });

function mountOrders() {
  const injector = createInjector({ providers: [orderSummary] });
  injector.activate();
  const location = createMemoryLocation();
  const navigation = createNavigation(matcher, { injector, location });
  return { injector, location, navigation };
}

function Orders({ navigation }: Pick<ReturnType<typeof mountOrders>, 'navigation'>) {
  const summary = useInject(orderSummary);
  const saved = useSignalValue(summary.savedQuantity);
  const released = useSignalValue(summary.releasedDrafts);
  const [navigationStatus, setNavigationStatus] = useState('ready');
  return (
    <div className="p-4">
      <p>Saved quantity {saved}</p>
      <p>Released drafts {released}</p>
      <p>Navigation {navigationStatus}</p>
      <NativeRouteButton
        navigation={navigation}
        target={{ routeId: 'order', params: { id: '42' } }}
      >
        Open order
      </NativeRouteButton>
      <NativeRouteButton
        navigation={navigation}
        target={{ routeId: 'orders' }}
        onResult={(result) => setNavigationStatus(result.status)}
      >
        All orders
      </NativeRouteButton>
      <RouterOutlet />
    </div>
  );
}

export default function App() {
  const [owner, setOwner] = useState<ReturnType<typeof mountOrders>>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    const orders = mountOrders();
    setOwner(orders);
    void orders.navigation
      .navigate(orders.location.current().href, { history: 'none' })
      .catch((failure) => setError(String(failure)));
    return () => {
      orders.navigation.dispose();
      orders.injector.dispose();
    };
  }, []);
  if (error) return <p>{error}</p>;
  if (!owner) return <p>Loading orders</p>;
  return (
    <InjectionProvider injector={owner.injector}>
      <NativeRouterProvider navigation={owner.navigation}>
        <Orders navigation={owner.navigation} />
      </NativeRouterProvider>
    </InjectionProvider>
  );
}
