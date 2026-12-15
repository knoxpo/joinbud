# Scopes and ownership

A reactive scope owns effects, watches and other long-running work, and decides when that work starts, pauses and stops for good. Scopes are how Joinbud makes sure that timers, subscriptions and requests never outlive the screen or service that started them.

## When to create a scope

Most of the time, a scope is created for you:

- Each service gets one from its injector. See [Dependency injection](../dependency-injection/index.md).
- `useSignalEffect` creates one per effect, tied to the component.
- Resources and observable adapters take an `owner` scope in their options. See [Resources and state](../resources/index.md#ownership).

Create one yourself with `createReactiveScope()` when you own a lifetime outside those: a widget mounted by hand, a background job, a test, or a script.

## Create a scope and register work

A new scope is inactive. Register work with `onActivate`, which can return a cleanup, and final cleanup with `onDispose`:

::example signals-scopes#create

`onActivate` and `onDispose` both return a function that removes the registration. Removing an `onActivate` registration while the scope is active also runs its cleanup. Registering with `onActivate` while the scope is already active starts the work straight away.

## Own effects and watches

[Effects and watches](effects.md) belong to the scope that is running when you create them. `scope.run(fn)` makes the scope current while `fn` runs:

::example signals-scopes#run

Under the hood, each effect is an `onActivate` registration: it starts when the scope activates and is cleaned up when the scope deactivates. `scope.run` is synchronous. Effects created after an `await` inside `fn` have no scope, and creating them throws an error.

## The lifecycle

A scope moves between three states:

::example signals-scopes#states

```mermaid
stateDiagram-v2
  [*] --> Inactive: createReactiveScope
  Inactive --> Active: activate
  Active --> Inactive: deactivate
  Inactive --> Disposed: dispose
  Active --> Disposed: dispose
  Disposed --> [*]
```

- **`activate()`** runs every `onActivate` callback in registration order and schedules effects. Calling it while active does nothing. If a callback throws, the scope deactivates again, cleaning up what already started, and the error is thrown.
- **`deactivate()`** runs the cleanups in reverse order. Registrations are kept, so a later `activate()` starts everything again, fresh.
- **`dispose()`** runs the active cleanups, then the `onDispose` callbacks in reverse registration order, and removes every registration. Errors are collected so that every callback still runs. Calling it twice is safe.

After `dispose()`, calling `run`, `activate`, `onActivate` or `onDispose` throws an error.

## Errors from effects

Pass `onError` to `createReactiveScope` to receive errors thrown by the scope's effects and watches. Without it, the error is reported and the process keeps running: in a browser it goes to the page's global `error` event, as an uncaught error would, and on a server it is written with `console.error`. `flushEffects(scope)` throws them to its caller instead, which is what you want in a test.

## Capture reads without subscribing

`captureSignalReads(fn)` runs `fn` and records which signals it read, like a computed value, but does not subscribe to them until you ask. This is the building block for renderer integrations such as `useRenderValue`: a render may be thrown away, so the subscription is added only once the result is used.

::example signals-scopes#capture

The returned object has:

- `value`, the result of `fn`;
- `isCurrent()`, which tells you whether every signal it read still has the same value;
- `subscribe(notify)`, which calls `notify` when one of those signals changes, and returns a release function.

Like a computed value, `fn` must be synchronous and must not write signals. You rarely need `captureSignalReads` in application code.

## How it relates to the other kinds

- Signals and computed values have no owner. They are plain values, and they are garbage collected when nothing references them.
- Effects, watches, resources and observable adapters do have an owner, because they hold on to something outside the graph.
- A service's scope is activated by its injector, and in React by the `InjectionProvider` after the render commits. See [Dependency injection](../dependency-injection/index.md).

## Pitfalls

- **Forgetting to activate.** Effects in an inactive scope never run. If nothing happens, check that someone calls `activate()`.
- **Forgetting to dispose.** A scope you create is yours to dispose. Until then, its active work keeps running.
- **Creating effects outside `scope.run`.** This throws an error. Create them during setup, inside `run`, not later in a callback.

## API reference

- [`createReactiveScope`](/docs/api/signals/createReactiveScope), [`ReactiveScope`](/docs/api/signals/ReactiveScope), [`ReactiveScopeOptions`](/docs/api/signals/ReactiveScopeOptions)
- [`flushEffects`](/docs/api/signals/flushEffects)
- [`captureSignalReads`](/docs/api/signals/captureSignalReads), [`ReadCapture`](/docs/api/signals/ReadCapture)
