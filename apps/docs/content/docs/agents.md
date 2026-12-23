# Agent guide

This page is for coding agents and the people who direct them. It states the mental model, the patterns to copy, the mistakes to avoid and how to choose between Joinbud's building blocks. `joinbud create` writes the same text into a new project as `AGENTS.md`.

::version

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

Run `joinbud check` after every change. It reports Joinbud rule violations that TypeScript alone does not. See the [CLI reference](cli/index.md).

## Canonical patterns

### State in a module

Signals can live in a module, outside any component. Export the functions that change them, and derive values with `computed`:

::example signals-react#state

### Reading signals in a component

::example signals-react#read

`useSignalValue(signal)` subscribes to one signal. `useRenderValue(() => ...)` subscribes to every signal the calculation reads. For state that belongs to one mounted component, use `useSignal`:

::example signals-react#local

### A service for one screen

Define the service once as an `@injectable` function. Without `providedIn`, each owner that lists it gets its own instance; `providedIn: 'root'` means one shared instance per application, with no provider needed. The decorator needs the [decorators plugin](decorators.md); without it, write the same service with `service(fn, options)`:

::example feature#service

::example feature#components

### External work in a service

A factory only allocates. Timers, subscriptions and requests start in `onActivate`, which returns its cleanup:

::example injector#lifecycle

### Client state, server data and HTTP together

::example state-overview#connect

### Writing to the server

An action runs once per call and is never retried for you. Refresh the resources that read the changed data afterwards:

::example state-actions#action

::example state-actions#refresh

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
- [Signals](signals/index.md), [dependency injection](dependency-injection/index.md) and [React](react.md).
- [State and data](resources/index.md): stores, resources, actions and the HTTP client.
- [Forms](forms/index.md), [routing](routing/index.md) and [rendering](rendering/index.md).
- [JoinBud Gate](gate/index.md): optional feature flags and rollouts, with their own [agent guide](gate/agents.md).
- [Comparison](compared.md): one app built with plain React, Zustand, Preact Signals and Joinbud.
- The API reference has one page per exported symbol, for example [`signal`](/docs/api/delta/signal), [`injectable`](/docs/api/di/injectable) and [`resource`](/docs/api/resource/resource).
