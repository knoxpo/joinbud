# Agent guide

This page is for coding agents and the people who direct them. It states the mental model, the patterns to copy, the mistakes to avoid and how to choose between Joinbud's building blocks. `joinbud create` writes the same text into a new project as `AGENTS.md`.

Written for Joinbud {{version}}.

## Mental model

1. **Signals hold all changing state.** Call a signal to read it. Write it with `set` or `update`. Code that reads a signal depends on it, and only that code updates. There are no dependency arrays.
2. **Services own state and behavior.** A service is an `@injectable` function: a factory registered with dependency injection, whose key is `serviceOf(fn)`. An injector builds it once per owner, starts its external work when the owner activates and cleans it up when the owner is disposed. Owners nest: application, screen, route, server request.
3. **React only renders.** Components resolve services with `useInject` and subscribe to signals with hooks. Resolving a service never subscribes a component. State and logic stay in services and plain modules, so they run and test without React.
4. **Server data is not client state.** A store holds state the app owns. A resource holds a copy of data that lives on a server, with its loading and error status. An action sends a change to the server.

## Commands

| Task                                         | Command                   |
| -------------------------------------------- | ------------------------- |
| Start the development server                 | `joinbud dev`             |
| Generate routes, check rules, run TypeScript | `joinbud check`           |
| Add a feature without being asked            | `joinbud add gate --yes`  |
| See what is wrong with the setup             | `joinbud doctor`          |
| Check, then build into `dist`                | `joinbud build`           |
| Run the project's tests                      | `joinbud test`            |
| Rewrite the saved route contract             | `joinbud routes generate` |

Run `joinbud check` after every change. It reports Joinbud rule violations that TypeScript alone does not. See the [CLI reference](https://joinbud.knoxpo.com/docs/cli.md).

## Canonical patterns

### State in a module

Signals can live in a module, outside any component. Export the functions that change them, and derive values with `computed`:

```tsx
// Signals can live outside components. A component that reads one re-renders
// when it changes, and components that do not read it are left alone.
interface CartItem {
  name: string;
  price: number;
  quantity: number;
}

const cart = signal<CartItem[]>([
  { name: 'Coffee beans', price: 14, quantity: 1 },
  { name: 'Filter papers', price: 4, quantity: 2 },
]);

// Computed values are cached and recalculate only when something they read changes.
const itemCount = computed(() => cart().reduce((count, item) => count + item.quantity, 0));
const total = computed(() => cart().reduce((sum, item) => sum + item.price * item.quantity, 0));

export function addToCart(name: string, price: number) {
  // Write a new array: signals compare values by reference.
  cart.update((items) => [...items, { name, price, quantity: 1 }]);
}
```

[See the complete example](https://joinbud.knoxpo.com/docs/examples/signals-react.md)

### Reading signals in a component

```tsx
export function CartBadge() {
  // Subscribe to exactly one signal.
  const count = useSignalValue(itemCount);
  return <span className="badge">{`${count} items`}</span>;
}

export function CartTotal({ currency }: { currency: string }) {
  // Combine any signals with props in one render calculation.
  const label = useRenderValue(() => `${currency} ${total().toFixed(2)}`);
  return <strong>{label}</strong>;
}
```

[See the complete example](https://joinbud.knoxpo.com/docs/examples/signals-react.md)

`useSignalValue(signal)` subscribes to one signal. `useRenderValue(() => ...)` subscribes to every signal the calculation reads. For state that belongs to one mounted component, use `useSignal`:

```tsx
export function QuantityPicker() {
  // useSignal is component-local state that is also a signal,
  // so it can be passed to services or computed values.
  const quantity = useSignal(1);
  const value = useSignalValue(quantity);
  return (
    <button type="button" onClick={() => quantity.update((n) => n + 1)}>
      {`Quantity: ${value}`}
    </button>
  );
}
```

[See the complete example](https://joinbud.knoxpo.com/docs/examples/signals-react.md)

### A service for one screen

Define the service once as an `@injectable` function. Without `providedIn`, each owner that lists it gets its own instance; `providedIn: 'root'` means one shared instance per application, with no provider needed. The decorator needs the [decorators plugin](https://joinbud.knoxpo.com/docs/decorators.md); without it, write the same service with `service(fn, options)`:

```tsx
// State and behavior for one todo screen. Without `providedIn`, each screen that lists it
// gets its own instance.
@injectable()
export function createTodoList() {
  const items = signal(['Write docs', 'Ship 0.1.0']);
  return {
    items,
    add: (text: string) => items.update((list) => [...list, text]),
  };
}
export const TodoList = serviceOf(createTodoList);
```

[See the complete example](https://joinbud.knoxpo.com/docs/examples/feature.md)

```tsx
function TodoCount() {
  // useInject resolves the service; useSignalValue subscribes to one of its signals.
  const { items } = useInject(TodoList);
  const count = useSignalValue(items).length;
  return <h2>{`${count} todos`}</h2>;
}

function NewTodo() {
  const { add } = useInject(TodoList);
  const text = useSignal('');
  // Signal-tracked effect: runs in the browser after commit, never on the server.
  useSignalEffect(() => {
    document.title = text() ? `Adding: ${text()}` : 'Todos';
  });
  return (
    <form onSubmit={() => add(text())}>
      <input onChange={(event) => text.set(event.currentTarget.value)} />
    </form>
  );
}

// Each mounted TodoScreen owns one TodoList, created on first use and disposed when the
// screen unmounts. Everything rendered inside it shares that list.
export const TodoScreen = withProviders([TodoList], function TodoScreen() {
  return (
    <>
      <TodoCount />
      <NewTodo />
    </>
  );
});
```

[See the complete example](https://joinbud.knoxpo.com/docs/examples/feature.md)

### External work in a service

A factory only allocates. Timers, subscriptions and requests start in `onActivate`, which returns its cleanup:

```ts
// No `providedIn`: not shared. Each screen that lists it gets its own instance.
@injectable()
export function createInvoiceDraft() {
  const client = inject(Api); // shared from the root
  const total = signal(0); // private to this screen

  // Factories only allocate. Start external work when the screen is active...
  onActivate(() => {
    const timer = setInterval(() => console.log('autosave', total()), 5000);
    return () => clearInterval(timer); // ...and stop it when it is not.
  });
  onDispose(() => console.log('draft closed'));

  return { client, total };
}
export const InvoiceDraft = serviceOf(createInvoiceDraft);
```

[See the complete example](https://joinbud.knoxpo.com/docs/examples/injector.md)

### Client state, server data and HTTP together

```ts
interface Product {
  id: number;
  name: string;
}

@injectable({ providedIn: 'root' })
function createCatalogue() {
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
}
const catalogue = serviceOf(createCatalogue);
```

[See the complete example](https://joinbud.knoxpo.com/docs/examples/state-overview.md)

### Writing to the server

An action runs once per call and is never retried for you. Refresh the resources that read the changed data afterwards:

```ts
interface Profile {
  name: string;
  email: string;
}
const server = { profile: { name: 'Ada', email: 'ada@example.com' } as Profile };

// An action wraps one write. Each call runs exactly once: no retries, no replays.
const saveProfile = action(async (changes: Partial<Profile>, { idempotencyKey, abortSignal }) => {
  abortSignal?.throwIfAborted();
  // Forward the key to your server so it can recognise a repeated request.
  console.log('PATCH /profile', idempotencyKey);
  server.profile = { ...server.profile, ...changes };
  return server.profile;
});

const saved = await saveProfile({ name: 'Ada Lovelace' }, { idempotencyKey: 'profile-42-1' });
```

[See the complete example](https://joinbud.knoxpo.com/docs/examples/state-actions.md)

```ts
// A resource reads the profile. After a write, refresh it to read the new data.
const profile = resource({ params: () => 'me', loader: async () => ({ ...server.profile }) });
profile.activate();

async function rename(name: string) {
  await saveProfile({ name });
  await profile.refresh(); // reloads even if a load was in progress
}
```

[See the complete example](https://joinbud.knoxpo.com/docs/examples/state-actions.md)

## Never do this

| Never                                                           | Do instead                                                                                  |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Read a signal by calling it in render: `<p>{count()}</p>`       | `useSignalValue(count)` or `useRenderValue(() => ...)`. A bare call does not re-render.     |
| Expect `useInject` to re-render the component                   | Read the service's signals through the signal hooks.                                        |
| Write `providers={[myService]}` inline in JSX                   | `withProviders([MyService], Component)`, or an array defined once outside the component.    |
| Wrap the app in an `InjectionProvider` only for root services   | Nothing: in the browser `providedIn: 'root'` services need no provider.                     |
| Pass both `providers` and `injector` to `InjectionProvider`     | Pass one: `providers` for an owned injector, `injector` for one you created.                |
| Start a timer, subscription or request in a service factory     | Start it in `onActivate` and return the cleanup.                                            |
| Call `inject` in a method, callback or after an `await`         | Call `inject` while the factory runs and keep the result in a variable.                     |
| Fetch in a component, `useEffect` or `effect`                   | Declare a `resource` in a service and read its `value`, `status` and `error` signals.       |
| Copy a resource's value into a store or another signal          | Read `value()` where you need it, or derive from it with `computed`.                        |
| Mirror derived state with `useState` and `useEffect`            | `computed`, or `linkedSignal` when the user may also overwrite the value.                   |
| Mutate a value in place: `items().push(x)`                      | Write a new value: `items.update((list) => [...list, x])`. Writes are compared by identity. |
| Write a signal inside `computed`                                | Keep `computed` a pure calculation. Writes belong in event handlers, actions and effects.   |
| Return a promise from `computed`, or `await` inside `effect`    | Load async data with a `resource`. Keep effects synchronous and cancel work in the cleanup. |
| Keep state in module globals in code that renders on the server | Put it in a service. Each server request gets its own injector.                             |
| Retry an action automatically                                   | Call it again yourself with the same `idempotencyKey`.                                      |
| Edit `.joinbud/routes.ts` by hand                               | Change the route definitions and run `joinbud routes generate`.                             |

## Which building block

| You need                                                                      | Use                                   | Package             |
| ----------------------------------------------------------------------------- | ------------------------------------- | ------------------- |
| One changing value                                                            | `signal`                              | `@joinbud/delta`    |
| A value calculated from other signals                                         | `computed`                            | `@joinbud/delta`    |
| A value that resets from a source but that the user can overwrite             | `linkedSignal`                        | `@joinbud/delta`    |
| State private to one mounted component, such as an open menu or a draft input | `useSignal`                           | `@joinbud/react`    |
| A client-side object with several fields, derived values and named changes    | `store`                               | `@joinbud/store`    |
| Many records by id                                                            | `reactiveMap`, `reactiveSet`          | `@joinbud/store`    |
| Data that lives on a server, with loading and error states                    | `resource`                            | `@joinbud/resource` |
| A write to the server                                                         | `action`                              | `@joinbud/resource` |
| An editable form with validation                                              | `@joinbud/forms`                      | `@joinbud/forms`    |
| State or behavior with an owner, a lifecycle or dependencies                  | `@injectable` and `serviceOf`         | `@joinbud/di`       |
| A configuration value with a default                                          | a `providedIn: 'root'` `@injectable`  | `@joinbud/di`       |
| A value that something else must supply                                       | `token`                               | `@joinbud/di`       |
| A component that owns its own services                                        | `withProviders`                       | `@joinbud/react`    |
| A switch or rollout that changes without a new build (optional)               | `defineFeatures` and `createFeatures` | `@joinbud/gate`     |

Two questions settle most cases:

- **Where does the value live?** In one component: `useSignal`. In one screen or route: an `@injectable()` service listed with `withProviders` on that screen. In the whole application: `@injectable({ providedIn: 'root' })`, which needs no provider. A module-level signal is fine for browser-only state that needs no lifecycle and no replacement in tests.
- **Who is the source of truth?** Your app: a `signal` or a `store`. A server: a `resource`. Other signals: `computed`.

A service is not an alternative to a signal, store or resource. It is the owner that holds them.

## Where to read more

- [llms.txt](https://joinbud.knoxpo.com/llms.txt) lists every guide and example as Markdown, and [llms-api.txt](https://joinbud.knoxpo.com/llms-api.txt) lists every exported symbol.
- [Signals](https://joinbud.knoxpo.com/docs/signals.md), [dependency injection](https://joinbud.knoxpo.com/docs/dependency-injection.md) and [React](https://joinbud.knoxpo.com/docs/react.md).
- [State and data](https://joinbud.knoxpo.com/docs/resources.md): stores, resources, actions and the HTTP client.
- [Forms](https://joinbud.knoxpo.com/docs/forms.md), [routing](https://joinbud.knoxpo.com/docs/routing.md) and [rendering](https://joinbud.knoxpo.com/docs/rendering.md).
- [JoinBud Gate](https://joinbud.knoxpo.com/docs/gate.md): optional feature flags and rollouts, with their own [agent guide](https://joinbud.knoxpo.com/docs/gate/agents.md).
- [Comparison](https://joinbud.knoxpo.com/docs/compared.md): one app built with plain React, Zustand, Preact Signals and Joinbud.
- The API reference has one page per exported symbol, for example [`signal`](https://joinbud.knoxpo.com/docs/api/delta/signal.md), [`injectable`](https://joinbud.knoxpo.com/docs/api/di/injectable.md) and [`resource`](https://joinbud.knoxpo.com/docs/api/resource/resource.md).
