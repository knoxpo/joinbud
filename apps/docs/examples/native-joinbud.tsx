/** Run routes, an injected service and a form field in a React tree for a native window. */
import assert from 'node:assert/strict';
import { createInjector, injectable, serviceOf } from '@joinbud/di';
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
import { mount, protocolVersion } from '@joinbud/native-react';
import type { NativeCommit, NativeHostNode } from '@joinbud/native-types';
import {
  createMemoryLocation,
  createNavigation,
  createRouteMatcher,
  defineRoutes,
} from '@joinbud/router';
import { signal } from '@joinbud/signals';

// #region model
// The same services and form models as in a web application. Nothing here knows about the host.
@injectable({ name: 'Order book' })
function createOrderBook() {
  return { savedQuantity: signal(0) };
}
const orderBook = serviceOf(createOrderBook);

const quantity = field<number>();
const draft = form<typeof quantity, number>({
  structure: quantity,
  initialValue: () => 1,
  mode: 'submit',
  schema: {
    '~standard': {
      version: 1,
      vendor: 'orders-example',
      validate: (value) =>
        typeof value === 'number' && value >= 2
          ? { value }
          : { issues: [{ message: 'Order at least 2' }] },
    },
  },
});
// #endregion

// #region screens
function OrderList() {
  return <p>Choose an order</p>;
}

function OrderDetail() {
  const { match } = useRoute();
  const book = useInject(orderBook);
  // `useNativeField` gives plain flags and operations in place of DOM attributes and events.
  const amount = useNativeField(draft);
  return (
    <div>
      <strong>Order {match.params.id}</strong>
      <p>Quantity {amount.value}</p>
      <button
        type="button"
        disabled={amount.disabled || amount.readOnly}
        onClick={() => amount.write(amount.value + 1)}
      >
        Add one
      </button>
      {amount.invalid && <p>{amount.messages.join(', ')}</p>}
      {/* Validates the form, then passes the value to `save`. Disabled while a submission runs. */}
      <NativeSubmitButton form={draft} save={(value) => book.savedQuantity.set(value)}>
        Save order
      </NativeSubmitButton>
    </div>
  );
}

const routes = defineRoutes([
  { id: 'orders', path: '', component: OrderList },
  { id: 'order', path: 'orders/:id', component: OrderDetail },
]);
// #endregion

// #region app
const injector = createInjector({ providers: [orderBook] });
injector.activate();
// A native window has no address bar, so the router keeps its history in memory.
const navigation = createNavigation(createRouteMatcher(routes, { rootId: 'orders-example' }), {
  injector,
  location: createMemoryLocation(),
});
const results: string[] = [];

function Orders() {
  const saved = useSignalValue(useInject(orderBook).savedQuantity);
  return (
    <div>
      <p>Saved quantity {saved}</p>
      {/* A button that navigates on click. `onResult` reports guards and redirects. */}
      <NativeRouteButton
        navigation={navigation}
        target={{ routeId: 'order', params: { id: '42' } }}
        onResult={(result) => {
          results.push(result.status);
        }}
      >
        Open order 42
      </NativeRouteButton>
      <RouterOutlet />
    </div>
  );
}

// `NativeRouterProvider` leaves focus and scrolling to the native host.
const app = (
  <InjectionProvider injector={injector}>
    <NativeRouterProvider navigation={navigation}>
      <Orders />
    </NativeRouterProvider>
  </InjectionProvider>
);
await navigation.navigate('/', { history: 'none' }); // show the first route
// #endregion

// #region mount
// In an application the desktop entry exports the component and the native worker mounts it.
// Mounting it directly shows what the host receives.
const commits: NativeCommit[] = [];
const errors: unknown[] = [];
const root = mount(app, {
  onCommit: (commit) => {
    commits.push(commit);
  },
  onError: (error) => {
    errors.push(error);
  },
});
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
const textOf = (node: NativeHostNode): string => node.text ?? node.children.map(textOf).join('');
const screen = () => (commits.at(-1)?.children ?? []).map(textOf).join('');
function find(nodes: readonly NativeHostNode[], label: string): NativeHostNode | undefined {
  for (const node of nodes) {
    if (node.tag === 'button' && textOf(node) === label) return node;
    const nested = find(node.children, label);
    if (nested) return nested;
  }
  return undefined;
}
async function shows(text: string) {
  const deadline = Date.now() + 5000;
  while (!screen().includes(text)) {
    if (Date.now() > deadline) throw new Error(`Expected ${text} in: ${screen()} ${errors.join()}`);
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
}
async function click(label: string) {
  // React runs a route view's effects in a task after its commit. A person cannot click sooner.
  await new Promise((resolve) => setTimeout(resolve, 20));
  const commit = commits[commits.length - 1];
  const button = find(commit.children, label);
  assert.ok(button?.clickable, `No clickable button ${label}`);
  const event = { protocol: protocolVersion, kind: 'click', id: button.id } as const;
  assert.equal(await root.dispatch({ ...event, revision: commit.revision }), true);
}

await shows('Choose an order');
assert.match(screen(), /Saved quantity 0/);
await click('Open order 42');
await shows('Order 42');
assert.deepEqual(results, ['committed']);
assert.match(screen(), /Quantity 1/);
// Submitting the initial quantity fails validation, so `save` does not run.
await click('Save order');
await shows('Order at least 2');
assert.equal(injector.get(orderBook).savedQuantity.peek(), 0);
await click('Add one');
await shows('Quantity 2');
await click('Save order');
await shows('Saved quantity 2');
assert.equal(injector.get(orderBook).savedQuantity.peek(), 2);
root.unmount();
navigation.dispose();
draft.dispose();
injector.dispose();
assert.deepEqual(errors, []);
