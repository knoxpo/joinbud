# Stores as services

Put each store in a dependency injection service, so its owner decides who shares it, when its side work runs and when it is released. A store has no lifecycle of its own; it lives exactly as long as the service that creates it.

## When to use which scope

- **App-wide**: one instance for the whole application, such as the cart or the signed-in user's preferences. Use `providedIn: 'root'`.
- **Per screen**: a fresh instance for each mounted screen, route or dialog, such as the filters of a product list. Use `@injectable()` with no `providedIn`, and list the service with `withProviders` on the screen.
- **Per server request**: on the server, every request has its own root injector, so `providedIn: 'root'` already means one store per request. See [Request scopes](../rendering/request-scopes.md).

## An app-wide store

The service creates the store in its factory and returns selections and actions. Components get the cart through the service and cannot patch it in ways the service does not offer:

::example state-store-services#app-wide

## A store per screen

An `@injectable()` service without `providedIn` binds nowhere by default. Each injector that lists it gets its own instance, while services from the root are still shared:

::example state-store-services#per-screen

In React, each component that lists the service with `withProviders` owns one store. Without React, a child injector stands for the screen:

::tabs React=state-store-services#screen-react | Without React=state-store-services#screen-plain

When the screen unmounts, its injector is disposed and the store goes with it. [Injector hierarchy](../dependency-injection/hierarchy.md) explains how lookups walk up to the root.

## Saving state

Stores have no built-in persistence or devtools panel. To save a store, subscribe to its `state` in an `onActivate` hook and write each snapshot to storage. Put the storage behind a [token](../dependency-injection/tokens-and-services.md), so the browser can provide `localStorage` and tests and the server can provide something else:

::example state-store-services#persist

The subscription is returned as the hook's cleanup, so saving stops when the owner deactivates. Reading the saved value happens in the factory, which runs before anything renders.

During development, `inspectRuntime` from `@joinbud/devtools` reports on any signal, including a store's `state` and its selections, when the Vite plugin's instrumentation is enabled. It shows a revision number and an observer count, never the values.

## A store's lifecycle

```mermaid
stateDiagram-v2
  [*] --> Built: first lookup runs the factory
  Built --> Active: owner activates
  Active --> Inactive: owner deactivates
  Inactive --> Active: owner activates again
  Active --> Disposed: owner is disposed
  Inactive --> Disposed: owner is disposed
  Built --> Disposed: owner is disposed
  Disposed --> [*]
```

- **Built**: the factory created the store with its initial state. You can read it and patch it, but `onActivate` work, such as saving, has not started.
- **Active**: `onActivate` hooks run. In React, the `InjectionProvider` activates its injector after the render commits.
- **Inactive**: their cleanups run. The store keeps its state, so reactivating continues where it left off.
- **Disposed**: `onDispose` hooks run and the injector refuses further lookups. Drop every reference to the service so the store can be garbage collected.

The store itself keeps working after disposal, because it is plain data. What stops is everything the owner started. [Lifecycle](../dependency-injection/lifecycle.md) covers the order in detail.

## Pitfalls

- **Returning the raw store.** Any component could then patch any key. Return selections and named actions.
- **Starting work in the factory.** A factory can run for a render React later throws away. Start subscriptions, timers and requests in `onActivate`.
- **A per-screen store with `providedIn: 'root'`.** Every screen would share one instance. Leave `providedIn` out and list it where each screen starts.
- **Listing the providers array inline.** `InjectionProvider` compares `providers` by identity. Use `withProviders`, or define the array outside the component.

## API reference

- [`injectable`](/docs/api/di/injectable), [`serviceOf`](/docs/api/di/serviceOf), [`token`](/docs/api/di/token), [`inject`](/docs/api/di/inject), [`onActivate`](/docs/api/di/onActivate), [`onDispose`](/docs/api/di/onDispose)
- [`withProviders`](/docs/api/react/withProviders), [`InjectionProvider`](/docs/api/react/InjectionProvider), [`useInject`](/docs/api/react/useInject), [`useSignalValue`](/docs/api/react/useSignalValue)
- [`store`](/docs/api/store/store), [`inspectRuntime`](/docs/api/devtools/inspectRuntime)
