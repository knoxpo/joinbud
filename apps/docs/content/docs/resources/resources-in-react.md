# Resources in React

In React, a resource lives in a service, and components read its `value` and `status` signals with `useSignalValue` to show loading, error and refreshing states. There is no separate data-fetching hook: the service owns the resource, and the component only renders it.

## When to use this pattern

- A screen shows server data and needs its own loading and error states.
- Two components on the same screen show the same data, and should share one load.
- Data must not be fetched by a render that React later throws away, or during server rendering.

## The service

The service creates the resource and ties it to its owner's lifecycle. It also owns the parameters, so components change them through the service:

::example state-resource-react#service

## Rendering the states

A component resolves the service with `useInject`, subscribes to each signal it renders with `useSignalValue`, and picks what to show. Without React, the same service works with an injector you control:

::tabs React=state-resource-react#view-react | Without React=state-resource-react#view-plain

Decide on `value()` first, then on `status()`:

| `value()` | `status()`            | Show                                              |
| --------- | --------------------- | ------------------------------------------------- |
| missing   | `'idle'`, `'loading'` | A placeholder                                     |
| missing   | `'error'`             | An error message, with a way to try again         |
| present   | `'refreshing'`        | The old data, marked as updating                  |
| present   | `'error'`             | The old data, with a message that it may be stale |
| present   | `'success'`           | The data                                          |

## When loading starts

```mermaid
sequenceDiagram
  participant React
  participant Provider as InjectionProvider
  participant Service
  participant Resource
  React->>Provider: render
  Provider->>Service: useInject builds the service
  Service->>Resource: create, status idle
  React->>Provider: commit
  Provider->>Service: activate the injector
  Service->>Resource: activate
  Resource->>Resource: load, status loading
  Resource-->>React: value and status signals change
```

Rendering only builds the service. The load starts when React commits and the `InjectionProvider` activates its injector, so a render that React discards, or a server render, never starts a request. When the screen unmounts, the injector deactivates and disposes, which cancels any load in progress.

## Sharing and scoping

- List the service with `withProviders` on a screen, or in its `InjectionProvider`, to give each mounted screen its own resource.
- Use `providedIn: 'root'` to share one resource across the whole app, such as the signed-in user's profile.
- Every component that resolves the same instance reads the same signals, so the data loads once.

[DI in React](../dependency-injection/react.md) covers providers and unmounting in detail.

## How it relates to the other pieces

- Components change parameters through the service, for example by setting a signal or patching a [store](store.md). The resource reloads on its own.
- For writes, call an [action](actions.md) from an event handler, then refresh the resource.
- On the server, the provider never activates, so resources stay idle. To render with data, preload it: see [Resources on the server](server-data.md).

## Pitfalls

- **Creating a resource in a component.** It would be created again on every render and never owned. Create it in a service.
- **Starting the load in the factory.** Call `activate()` in `onActivate`, not in the factory, or a discarded render can start a request.
- **Reading `value()` without subscribing.** `products.value()` in render returns the current value but does not re-render on change. Use `useSignalValue`, or `useRenderValue` for a calculation over several signals.
- **Inline providers.** `InjectionProvider` compares the providers array by identity. Use `withProviders`, or define the array outside the component.

## API reference

- [`InjectionProvider`](/docs/api/react/InjectionProvider), [`useInject`](/docs/api/react/useInject), [`useSignalValue`](/docs/api/react/useSignalValue), [`useRenderValue`](/docs/api/react/useRenderValue)
- [`resource`](/docs/api/resource/resource), [`Resource`](/docs/api/resource/Resource)
