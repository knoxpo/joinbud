# Lifecycle

Every injector moves from inactive to active to disposed, and its services start, pause and end their external work as it does. Building a service and starting its work are separate steps, so a value can be resolved without side effects and published only when its consumer is real.

## When this matters

Use lifecycle hooks for any work with an effect outside the service:

- timers, intervals and polling;
- subscriptions to sockets, event sources or other stores;
- requests that should stop when nobody is looking;
- anything you need to close, release or flush at the end.

Keep that work out of the factory. The factory runs once to build the value; the hooks decide when the work runs.

## Lifecycle hooks

Register hooks while the factory runs:

::example di-lifecycle#hooks

- `onActivate(start)` runs `start` each time the owner activates. If `start` returns a function, that cleanup runs when the owner deactivates or is disposed. If the owner is already active, `start` runs as soon as the service is committed.
- `onDispose(cleanup)` runs `cleanup` once, when the owner is disposed.
- Signal effects created in the factory belong to the service's reactive scope. They also wait for activation, pause on deactivation and end on disposal.

Both hooks return a function that cancels the registration. They throw `onActivate requires a service factory` outside a factory or `useFactory` provider, including inside `runInInjectionContext`.

## An injector's life

An injector is created inactive. It resolves services on demand at any point in its life, and only starts their work while it is active:

```mermaid
stateDiagram-v2
  [*] --> Inactive: createInjector or createChild
  Inactive --> Active: activate
  Active --> Inactive: deactivate
  Inactive --> Disposed: dispose
  Active --> Disposed: dispose
  Disposed --> [*]
```

::example di-lifecycle#injector

- **Create.** `createInjector()` or `createChild()` returns an inactive injector. Nothing runs.
- **Resolve.** `get(key)` builds and caches what is missing. In an inactive injector, nothing starts.
- **Activate.** `activate()` runs every `onActivate` of its committed services, in the order they were committed. Repeat calls do nothing.
- **Deactivate.** `deactivate()` runs their cleanups in reverse order. The instances and their state stay, so a later `activate()` starts the same instances again.
- **Dispose.** `dispose()` is final. Repeat calls do nothing. Lookups, `activate()` and `createChild()` on it, or on any of its descendants, throw `Injector has been disposed`.

Each injector activates only its own services. Activating a child does not activate its parent, and a root service resolved through an active child waits until the root itself is active. In React, every `InjectionProvider` activates its own injector; outside React, you activate each one yourself.

## A service's life

A service instance belongs to the injector that owns its provider. It passes through these stages:

```mermaid
stateDiagram-v2
  [*] --> Candidate: factory runs
  Candidate --> [*]: discarded or dropped
  Candidate --> Published: commit
  Published --> Running: owner is active
  Running --> Published: owner deactivates
  Published --> Disposed: owner disposes
  Running --> Disposed: owner disposes
  Disposed --> [*]
```

- **Candidate.** The factory has run and the value exists, but nothing has started and the owner has not taken it on yet.
- **Published.** The owner caches the instance and will clean it up. If the owner is inactive, the work waits.
- **Running.** Its `onActivate` callbacks and signal effects are live.
- **Disposed.** Activation cleanups ran, then `onDispose` callbacks in reverse order of registration. The owner forgets the instance.

A candidate that is discarded runs its `onDispose` callbacks without ever having activated, so do not assume that `onDispose` follows `onActivate`. A candidate that is simply dropped, as in a render React abandons, runs nothing and is garbage collected.

## Staged resolution

Resolving and publishing are separate steps so that a renderer can try a render and throw it away. `injector.beginResolution()` returns a `Resolution`:

1. Its `get(key)` builds candidates without starting any of their work, even when the provider lives in an ancestor that is already active.
2. `commit()` publishes the candidates to their owners, dependencies first, and activates those whose owner is active.
3. `discard()` releases them. Discarded candidates never activate.

::example di-lifecycle#staged

```mermaid
sequenceDiagram
  participant You
  participant Resolution
  participant Owner
  You->>Owner: beginResolution
  You->>Resolution: get key
  Resolution->>Resolution: run factories
  alt commit
    You->>Resolution: commit
    Resolution->>Owner: publish dependencies first
    Owner->>Owner: activate if active
  else discard
    You->>Resolution: discard
    Resolution->>Resolution: release candidates
  end
```

Two open resolutions that reach the same service in the same owner share one candidate, so it is built once. A plain `injector.get(key)` follows the same protocol and commits before returning. Repeating `commit()` or `discard()` does nothing, and `discard()` after a commit does nothing. A discarded resolution is closed: calling `get` or `commit()` on it throws `Resolution is closed`.

If an `onActivate` throws during commit, the services started by that commit are stopped again, the resolution is discarded and the error is thrown. The next lookup builds a fresh instance. A factory that throws leaves nothing behind either, so the next lookup retries.

## Activation and disposal order

Within one owner, order follows dependencies:

- **Activate:** in the order the services were committed, which puts dependencies before the services that use them.
- **Deactivate:** in reverse, so a service stops before the services it depends on.
- **Dispose:** in reverse, for the same reason.

### Disposal order

`dispose()` on an injector disposes its child injectors first, newest first, then its own services, newest first:

::example di-lifecycle#order

```mermaid
sequenceDiagram
  participant You
  participant Shop as shop injector
  participant Checkout as checkout injector
  You->>Shop: dispose
  Shop->>Checkout: dispose
  Checkout->>Checkout: stop and dispose cart
  Shop->>Shop: stop and dispose http
```

If a cleanup throws, the remaining cleanups still run. The errors are thrown together afterwards, as an `AggregateError` when there is more than one.

## Errors from a service's effects

An effect or watch that a service starts runs later, from its scope's queue, so there is no caller to throw to. Pass `onError` when you create the injector to receive those errors; child injectors inherit it unless they set their own:

```ts
const root = createInjector({ providers, onError: (error) => report(error) });
```

Without `onError`, the error is reported and nothing stops: a browser raises the page's global `error` event, and a server logs it with `console.error`.

## Fresh instances with construct

`injector.construct(service)` builds a new instance on every call and makes the injector its owner, with the same lifecycle as a cached service. Use it when one owner needs several independent copies, such as one per upload:

::example di-lifecycle#transient

## Pitfalls

- **Starting work in the factory.** It runs before activation and never stops on deactivation. Use `onActivate`.
- **Assuming the parent is active.** A screen's injector can be active while the root is not. Root services wait for the root.
- **Assuming `onDispose` means the service ran.** A discarded candidate is disposed without activating.
- **Relying on order across injectors.** Order is defined within one owner. Different injectors activate when their own `activate()` is called.
- **Disposing from inside `onActivate`.** Disposing an injector involved in the current activation throws `Reentrant injector publication`.

## API reference

- [`onActivate`](/docs/api/di/onActivate), [`onDispose`](/docs/api/di/onDispose)
- [`Injector`](/docs/api/di/Injector), [`createInjector`](/docs/api/di/createInjector)
- [`Resolution`](/docs/api/di/Resolution)
