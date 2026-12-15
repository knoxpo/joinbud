# DI in React

`InjectionProvider` gives a React subtree its own injector, and `useInject` resolves services from it, so a service's lifecycle follows the mounted component tree. This page shows how the two lifecycles line up: render, commit, activation, unmount and disposal.

## When to use it

- Wrap a screen, editor or dialog in an `InjectionProvider` with `providers` when it should have its own instances, created on mount and disposed on unmount. Pass `onError` to receive errors thrown by the effects of services created there; see [Errors from a service's effects](lifecycle.md#errors-from-a-services-effects).
- Pass an `injector` you created yourself at the top of the tree for an application root or a server request.
- Call `useInject(key)` in any component below a provider to get a service.

The React-specific API is covered in [React](../react.md). This page focuses on ownership and timing.

## A screen with its own service

::tabs React=di-react#screen | Without React=di-react#steps

Each mounted `EditorScreen` owns one `EditorDraft`. Its autosave runs only while the screen is mounted, and stops when the screen unmounts. The Without React tab performs the same steps with the injector API, which is also a good way to test a service.

## Mount and unmount

An `InjectionProvider` with `providers` creates its injector during render and leaves it inactive. It activates the injector only after React commits the tree, and disposes it after unmount:

```mermaid
sequenceDiagram
  participant React
  participant Provider as InjectionProvider
  participant View as Component
  participant Injector
  React->>Provider: render
  Provider->>Injector: createChild, inactive
  React->>View: render
  View->>Injector: useInject stages a resolution
  Note over Injector: factory runs, nothing starts
  React->>React: commit to the DOM
  React->>View: run effects, children first
  View->>Injector: commit the resolution
  React->>Provider: run effect
  Provider->>Injector: activate
  Note over Injector: onActivate runs
  React->>Provider: unmount cleanup
  Provider->>Injector: deactivate
  Note over Injector: activation cleanups run
  Provider->>Injector: dispose on next microtask
  Note over Injector: onDispose runs
```

Step by step:

1. **Render.** The provider creates a child of the nearest enclosing provider's injector, or a new root at the top of the tree. `useInject` calls `beginResolution()` and `get(key)`. Factories run and build candidates. Nothing starts.
2. **Commit.** React runs effects from the leaves up. Each `useInject` effect commits its resolution, publishing the services to their owners. Then the provider's effect calls `activate()`, which runs `onActivate` for every committed service.
3. **Later mounts.** A component that mounts under an already active provider commits its resolution, and the new service starts right away.
4. **Unmount.** The provider's cleanup calls `deactivate()` at once, so timers and subscriptions stop immediately. It disposes the injector on the next microtask, which runs `onDispose` and disposes any child injectors.

Because effects run from the leaves up, nested providers activate inner first. A screen's services can start before the root's services. Do not rely on activation order across injectors.

## Abandoned renders

React may render a component and then throw the result away: an interrupted transition, a suspended tree that never commits, or an error caught by a boundary. In that case:

- the provider's injector was created but never activated, and it is not attached to its parent;
- `useInject` built candidates but never committed them;
- no effect ran, so nothing was activated.

The candidates and the injector are garbage collected. Their `onActivate` and `onDispose` callbacks never run. This holds even when the service is owned by an ancestor that is already active: reaching it in an abandoned render never starts it. That is why factories must only allocate: anything a factory opens would leak.

## Strict Mode

In development, Strict Mode runs each effect, its cleanup and the effect again. For a provider, that means activate, deactivate, activate:

```mermaid
sequenceDiagram
  participant React
  participant Provider as InjectionProvider
  participant Injector
  React->>Provider: run effect
  Provider->>Injector: activate
  React->>Provider: replay cleanup
  Provider->>Injector: deactivate and schedule dispose
  React->>Provider: replay effect
  Provider->>Injector: activate and cancel dispose
```

The service instances stay the same. Their `onActivate` runs twice and its cleanup once, so make sure the cleanup fully undoes the start. The scheduled disposal is cancelled because the same mounted provider renews its lease before the microtask runs.

## Component lifecycle versus service lifecycle

| Component event               | Service effect                                              |
| ----------------------------- | ----------------------------------------------------------- |
| First render of a provider    | Inactive injector created                                   |
| Render that calls `useInject` | Factory runs once per owner, producing a candidate          |
| Re-render                     | Same instance; nothing runs                                 |
| Commit                        | Candidate published; started at once if its owner is active |
| Provider effect               | Injector activated; `onActivate` runs                       |
| Unmount                       | Deactivated at once; disposed on the next microtask         |
| Render thrown away            | Nothing starts; candidates are garbage collected            |

A service outlives any one component that reads it. Two components under the same provider get the same instance, and the instance ends when the provider that owns it unmounts, not when the last reader does. A root service read from a screen lives as long as the root.

## Injectors you create yourself

Pass `injector` instead of `providers` for an injector whose life is not tied to one component, such as the application root:

::example di-react#root

React never activates, deactivates or disposes an injector passed this way. Call `activate()` when the application starts and `dispose()` when it shuts down. If you forget to activate it, its services resolve but their `onActivate` callbacks never run. On the server, a request's injector stays inactive; see [Server rendering](../rendering/index.md).

## Pitfalls

- **A new providers array on every render.** The provider compares `providers` by identity and throws `Remount InjectionProvider with a new key to replace its configuration`. Define the array outside the component, and change configuration by giving the provider a new `key`.
- **Passing both `injector` and `providers`.** That throws; choose one.
- **`useInject` outside a provider.** It throws `useInject requires an InjectionProvider`.
- **Expecting `useInject` to re-render.** Resolving a service does not subscribe the component. Read its signals with the [signal hooks](../react.md#reading-signals).
- **Side effects in factories.** A thrown-away render can run a factory. Start work in `onActivate`.

## API reference

- [`InjectionProvider`](/docs/api/react/InjectionProvider), [`InjectionProviderProps`](/docs/api/react/InjectionProviderProps)
- [`useInject`](/docs/api/react/useInject)
- [`Injector`](/docs/api/di/Injector), [`Resolution`](/docs/api/di/Resolution)
- [`onActivate`](/docs/api/di/onActivate), [`onDispose`](/docs/api/di/onDispose)
