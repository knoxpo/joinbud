# How it works

The concept pages each explain one building block. This page shows them working together: what exists when the app starts, what happens between a click and the new pixels, where computation runs, how data from a server arrives, and how everything is cleaned up. Each section links to the page that covers its step in depth.

## The layers

```mermaid
flowchart TB
  React["React components: render only"] -->|useInject| DI["Injectors: own services and their lifetimes"]
  React -->|useSignalValue, useRenderValue| Signals["Signals: hold every changing value"]
  DI --> Services["Services: state and behaviour"]
  Services --> Signals
  Services --> Data["Resources, actions, stores, forms"]
  Data --> Signals
  Router["Router: one child injector per matched route"] --> DI
  SSR["SSR: one injector per request"] --> DI
```

Read it bottom up. [Signals](signals/index.md) hold every value that changes. [Services](dependency-injection/index.md) own those signals and the work around them. Injectors give each service an owner: the application, a screen, a route or a server request. [React](react.md) only reads: it resolves services and subscribes to exactly the signals it shows.

## Startup lifecycle

```mermaid
sequenceDiagram
  participant Main as main.tsx
  participant Root as Root injector
  participant React
  participant Provider as InjectionProvider
  participant Service
  Main->>Root: createInjector(providers)
  Main->>React: render the app with the root injector
  React->>Provider: render
  Provider->>Service: useInject: run the factory once, no side effects
  React->>React: commit the tree to the screen
  Provider->>Root: activate
  Root->>Service: onActivate: start timers, subscriptions, requests
```

Building a service and starting its work are separate. A factory only allocates; external work starts in `onActivate`, after React has committed. If React abandons a render, the service it built never starts anything. See [lifecycle](dependency-injection/lifecycle.md) and [DI in React](dependency-injection/react.md).

## Interaction cycle

This is what happens for every user action, from the event to the screen:

```mermaid
sequenceDiagram
  actor User
  participant View as Component
  participant Service as CartService
  participant Qty as quantity signal
  participant Total as total computed
  participant Effect as autosave effect
  User->>View: click "Add one"
  View->>Service: cart.add()
  Service->>Qty: quantity.update(n => n + 1)
  Qty-->>Total: mark stale, nothing recalculated yet
  Qty-->>View: notify subscribers of quantity
  Qty-->>Effect: queue for the next microtask
  View->>Total: render reads total()
  Total->>Total: recalculate once, cache the result
  Note over View: React commits the new DOM
  Effect->>Total: microtask: read total(), save it
```

- **Writes are cheap.** A write marks dependents stale and notifies subscribers. Nothing recalculates until someone reads it.
- **Only readers update.** A component re-renders when a signal it subscribed to changes. A component that only called `useInject` does not.
- **Effects run after.** Effects are queued and run on a microtask, once for all the writes before it, and only if a value they read really changed. See [effects](signals/effects.md) and [batching](signals/batching.md).

## Computation cycle

```mermaid
flowchart LR
  Write["signal.set or update"] --> Stale["dependents marked stale"]
  Stale --> Read{"read by a render, effect or another computed?"}
  Read -->|no| Idle["no work"]
  Read -->|yes| Recalc["computed recalculates"]
  Recalc --> Equal{"equal to the last value?"}
  Equal -->|yes| Stop["readers of it do not rerun"]
  Equal -->|no| Propagate["readers rerun"]
```

Derived values are pure functions in `computed`. They are lazy, cached and compared, so a long chain of derived values only costs work when its result is read and only spreads when it changes. Heavy calculations can move to Rust with [compute](compute.md) and come back as a resource.

## Data cycle

Server data follows its own loop, separate from state the app owns:

```mermaid
sequenceDiagram
  participant View as Component
  participant Res as resource
  participant Act as action
  participant Server
  Note over Res: owner activates: status loading
  Res->>Server: GET /cart
  Server-->>Res: data
  Note over Res: status success, value() set
  Res-->>View: re-render with value()
  View->>Act: run(item), user clicks Save
  Act->>Server: POST /cart/items
  Server-->>Act: ok
  Act->>Res: refresh()
  Note over Res: status refreshing, old value kept
  Res->>Server: GET /cart
  Server-->>Res: new data
  Res-->>View: re-render
```

A resource loads only while its owner is active, cancels when its inputs change or its owner goes away, and exposes `value`, `status` and `error` as signals. An action is one write, never retried for you. See [state and data](resources/index.md) and [the status lifecycle](resources/resource-lifecycle.md#the-status-lifecycle).

## View-change cycle

A change of screen is a change of owner. The router gives every matched route its own child injector, so a route's services start when it is entered and stop when it is left:

```mermaid
stateDiagram-v2
  [*] --> Matched: URL recognized, route injector created
  Matched --> Guarded: canMatch, canDeactivate, canActivate
  Guarded --> Resolved: resolvers load route data
  Resolved --> Committed: snapshot published, services committed
  Committed --> Rendered: RouterOutlet renders, injector activates
  Rendered --> Kept: next URL keeps this route
  Kept --> Rendered
  Rendered --> Retired: next URL leaves this route
  Retired --> [*]: injector disposed, cleanups run
  Guarded --> [*]: a guard says no, nothing changes
```

Until the commit step, the old page stays on screen unchanged. See [the navigation lifecycle](routing/navigation-lifecycle.md) for each step in order.

## On the server

Each request gets a fresh injector, so no state leaks between users. The server matches, guards and resolves, streams HTML, writes only the values you approve into the page, and releases the injector when the stream ends. The browser hydrates and takes over. See [a request's journey](rendering/index.md#a-requests-journey).

## Shutdown

```mermaid
stateDiagram-v2
  [*] --> Inactive: created
  Inactive --> Active: owner committed
  Active --> Inactive: deactivate, onActivate cleanups run
  Inactive --> Active: activate again
  Active --> Disposed: unmount, route left or request ended
  Inactive --> Disposed
  Disposed --> [*]: onDispose runs, effects stop, resources cancel
```

The same three states apply to every owner: an application, a provider, a route or a request. Nothing outlives its owner.

## Next

- [Quick start](quick-start.md): build and run an app.
- [Agent guide](agents.md): the mental model as rules, and which building block to choose.
- [How a native app works](native/how-it-works.md): the same app in a desktop window.
