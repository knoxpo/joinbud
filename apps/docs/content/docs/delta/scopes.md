# Scopes and effects

Signals and computed values only hold and derive state. To do something when state changes, such as updating the DOM, sending a request or writing a log, you use a **reaction**: an `effect` or a `watch`. Reactions keep running until they are stopped, so in Delta every reaction belongs to a **scope** that starts and stops it.

All of it is imported from `@joinbud/delta`. The examples are [Scopes, effects and watches](/docs/examples/delta-scopes).

## Why scopes

A reaction that is never stopped keeps its inputs subscribed and keeps running: a leak in a browser, and on a server a bug that lets one request's code react to another's state. Many signal libraries leave stopping reactions to you. Delta has no global owner instead: an `effect` or `watch` created outside a scope throws `effect must be created inside scope.run()`. Whatever owns a piece of work, such as an application, a screen, a component or a server request, creates a scope, and disposing that scope stops everything it owns.

## Scopes

[`createReactiveScope(options?)`](/docs/api/delta/createReactiveScope) creates a scope. A scope moves through three states:

| State        | How it gets there               | Its reactions                                                      |
| ------------ | ------------------------------- | ------------------------------------------------------------------ |
| **Inactive** | Just created, or `deactivate()` | Registered but not running                                         |
| **Active**   | `activate()`                    | Running: they run once, then again whenever their inputs change    |
| **Disposed** | `dispose()`, or its parent's    | Stopped for good; final cleanups have run; new registrations throw |

Its methods:

| Method               | Does                                                                                                                              |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `run(fn)`            | Runs `fn` with this scope as the owner of every effect, watch, resource and collection view it creates; returns what `fn` returns |
| `activate()`         | Starts the registered work. Does nothing if already active                                                                        |
| `deactivate()`       | Stops the active work and runs its cleanups; registrations stay, and a later `activate()` restarts them                           |
| `dispose()`          | Stops the work, runs final cleanups in reverse order and refuses further registrations                                            |
| `onActivate(start)`  | Registers work that starts on each activation; `start` may return its cleanup                                                     |
| `onDispose(cleanup)` | Registers final cleanup, run once on dispose                                                                                      |

Create the scope, create its reactions inside `scope.run`, then activate it:

::example delta-scopes#scope

::demo delta-scope Activate the scopes, change count and stop them. An effect runs only while its scope is active, its cleanup runs before the next run and when the scope stops, and disposing the parent also disposes the child.

### Kinds of scope

There is one scope type; what makes scopes different is what owns them and the options they are created with:

- **A root scope** for an application, created once at start-up and disposed when it unmounts.
- **A child scope**, created with `parent`, for a screen, feature or component. Disposing the parent disposes it.
- **A request scope** on a server, created per request and disposed when the response is sent, so nothing from one request survives into the next.
- **A test scope**, created per test, flushed with `flushEffects` and disposed in the test's cleanup.

The options:

| Option     | Does                                                                                                          |
| ---------- | ------------------------------------------------------------------------------------------------------------- |
| `parent`   | Disposing `parent` disposes this scope                                                                        |
| `onError`  | Receives errors thrown by this scope's effects, after the other effects have run. Defaults to `console.error` |
| `schedule` | Decides when queued effects run: it receives a `flush` function to call later. Defaults to a microtask        |

### Lifecycle work

`onActivate` is for work that is not an effect: a timer or a socket. For an event listener, use [`hostListener`](#host-events). It starts on every activation, and the cleanup it returns runs on deactivation and on dispose. `onDispose` runs once, at the very end:

::example delta-scopes#lifecycle

## Effects

[`effect(fn)`](/docs/api/delta/effect) runs `fn`, records every signal it reads, and runs it again whenever one of them changes. If `fn` returns a function, that is its cleanup: it runs before the next run and when the effect stops.

- The first run happens when the scope is active and its queue is flushed.
- Later runs are queued by writes, deduplicated, and run after the outermost batch by the scope's scheduler. An effect runs once per flush however many of its inputs changed.
- While the scope is inactive, nothing runs. On reactivation the effect runs again with the current values.
- `effect` returns a function that stops that one effect and runs its cleanup, without touching the rest of the scope.

## Watches

[`watch(source, callback, options?)`](/docs/api/delta/watch) follows one explicit source, any signal or function that reads signals, and calls `callback(value, previous)` when its value changes. Unlike an effect, the callback's own reads are not tracked, so reading other signals inside it does not make it rerun.

::example delta-scopes#update

By default a watch skips the current value and calls back only on changes. `emitInitial: true` calls back at once with `previous` undefined:

::example delta-scopes#watch-options

Like `effect`, `watch` returns a stop function (an "unwatch"), and its callback may return a cleanup.

| Use         | When                                                                                        |
| ----------- | ------------------------------------------------------------------------------------------- |
| `effect`    | The side effect depends on everything it reads: render this, sync that                      |
| `watch`     | One value drives the side effect, and you need the previous value or untracked reads inside |
| `subscribe` | Outside the graph and outside a scope: a logger or a non-reactive library                   |
| `observe`   | You must also hear about failures: framework adapters                                       |

## Host events

[`hostListener(target, type, handler, options?)`](/docs/api/delta/hostListener) listens for an event of the host, such as a key press on the document, while the scope is active. It replaces `addEventListener` with its matching `removeEventListener`:

::example delta-scopes#host

The target is one of:

- `'window'` or `'document'`, looked up on the running host when the listener attaches. On a server there is none and nothing attaches, so the call needs no guard.
- An element, socket or anything else with `addEventListener`.
- A function that returns a target or nothing. A signal is one: when its value changes, the listener moves to the new target.

The handler's parameter is typed from the target: `keydown` on `'document'` gives a `KeyboardEvent`. For a name the target has no `on...` property for, such as `focusin`, annotate the parameter yourself.

- The listener attaches when the scope's queue is flushed, on a microtask after activation, like an effect.
- Signals read in the handler are not tracked.
- `options` go to `addEventListener`. With `once`, each new activation or target hears one more event.
- It returns a function that stops this one listener.

The same call works in [JoinBud Native](../native/elements.md#the-dom-in-a-native-app), where the events come from GPUI. In Rust, `Scope::host_listener` listens to a `HostEvents` source that the application feeds from its host.

## Running effects now

Effects normally run on a microtask after a change. [`flushEffects(scope)`](/docs/api/delta/flushEffects) runs that scope's queue at once. Tests use it to assert on effects without awaiting; server code uses it to settle effects before rendering. When an effect throws during `flushEffects`, the other effects still run and then the error is thrown from `flushEffects` (several errors as an `AggregateError`). When the scheduled flush runs instead, errors go to the scope's `onError`.

An effect that writes a signal its own run reads schedules itself again. Delta stops after 100 rounds and reports `Reactive effect loop exceeded 100 scheduling rounds`.

## Observing failures

[`observe(signal, notify)`](/docs/api/delta/observe) calls `notify` whenever the signal's state changes: a new value, a computed that starts to throw, or one that recovers. `subscribe` reports values only, and says nothing when a computed starts failing. `notify` receives nothing; read the signal again to get the value or the error. Framework bindings use `observe` to re-render on errors as well as values.

::example delta-scopes#observe

`observe` needs no scope: like `subscribe`, it returns an unsubscribe function.

## Call sequence

A scope, one effect and one signal, from creation to disposal:

```mermaid
sequenceDiagram
  participant App
  participant Scope
  participant E as effect
  participant S as signal
  App->>Scope: createReactiveScope()
  App->>Scope: scope.run(create the effect)
  Scope->>E: register, not running yet
  App->>Scope: activate()
  Scope->>E: first run, on a microtask or flushEffects
  E->>S: read, becomes a dependency
  App->>S: set(next)
  S->>Scope: queue the effect
  Scope->>E: run the cleanup, then run again
  App->>Scope: dispose()
  Scope->>E: stop and run the cleanup
  Scope->>Scope: run onDispose callbacks in reverse order
```

## States

Every scope, and so every effect, watch, resource and view it owns, is in one of three states:

```mermaid
stateDiagram-v2
  [*] --> Inactive: createReactiveScope
  Inactive --> Active: activate, effects and onActivate work start
  Active --> Inactive: deactivate, cleanups run
  Active --> Disposed: dispose, or the parent is disposed
  Inactive --> Disposed: dispose
  Disposed --> [*]: onDispose has run, new registrations throw
```

## In a framework

The bindings create scopes for you. In React and Preact, [`useDeltaScope`](/docs/api/delta-react/useDeltaScope) gives a component a scope that is active while it is mounted, and [`useDeltaEffect`](/docs/api/delta-react/useDeltaEffect) runs an effect in it, and [`useHostListener`](/docs/api/delta-react/useHostListener) listens for a host event. In Vue, the refs from `toVueRef` end with the current Vue scope. See [React](react.md) and [Vue](vue.md).
