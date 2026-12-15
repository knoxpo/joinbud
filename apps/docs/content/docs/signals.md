# Signals

A signal is a value that tells its readers when it changes. `@joinbud/signals` is the reactive core of Joinbud: form fields, resource status, stores and route state are all built from signals, so what you learn here applies everywhere.

The idea in one sentence: **read a signal and you depend on it; write it and exactly its readers update.** There are no dependency arrays and no selectors to keep in sync.

## Your first signal

Create a signal with an initial value. Call it to read; use `set` or `update` to write:

::example counter#basics

Writes are compared with `Object.is`. Writing the value a signal already holds notifies nobody. Pass `{ equal }` as a second argument to `signal()` to supply your own comparison.

Signals hold values by reference. To change an object or array, write a new one: mutating the stored value in place does not notify anyone.

## Using signals in React

Signals don't have to live inside components. Define them in a module, or in a service (see [Dependency injection](dependency-injection.md)), and read them from any component that needs them:

::example signals-react#state

Components read signals through hooks, and re-render only when what they read changes. Outside React, the same signals are read by calling them and observed with `subscribe`:

::tabs React=signals-react#read | Without React=signals-react#outside

`useSignalValue(signal)` subscribes to one signal. `useRenderValue(() => ...)` runs a calculation and subscribes to every signal it reads. Here, `CartBadge` re-renders when the item count changes, but not when only the prices do.

For state that belongs to one component, `useSignal(initial)` works like `useState`, except that the value is a signal you can pass around:

::example signals-react#local

> Calling `count()` directly in render returns the current value, but does not subscribe the component. Read signals in components through the hooks.

## Derived values

`computed(fn)` derives a value from other signals. It is lazy and cached: it runs only when read, and reruns only when a signal it read last time has changed.

::example reactivity#derived

A computed value tracks the signals it actually read on its last run. If a branch stops reading a signal, changes to that signal no longer rerun it.

Computations must be synchronous and must not write signals. A computation that throws keeps the error and recovers when one of its inputs changes.

| Helper                                  | Result                                                            |
| --------------------------------------- | ----------------------------------------------------------------- |
| `computed(fn)`                          | Any calculation over other signals                                |
| `select(source, project, equal?)`       | One projected value, with optional custom equality                |
| `combine([a, b], project?)`             | A tuple of values, optionally projected                           |
| `mergeSignals({ a, b })`                | A read-only record that keeps its identity while values are equal |
| `linkedSignal({ source, computation })` | A writable value that resets when its source changes              |

### Selections that depend on a list

A linked signal is writable, like a normal signal, but recomputes whenever its source changes. The computation receives the previous value, so it can keep a choice that is still valid:

::example reactivity#linked

Manual writes never flow back into the source.

## Batching

A write applies immediately, and reads always see consistent values. `batch(fn)` only delays notifications: observers run once, after the batch, with the settled values.

::example reactivity#batch

## Effects and scopes

Effects connect signals to the outside world: logging, timers, network requests. Every effect belongs to a **scope**, which decides when it runs and when it stops:

::example reactivity#scope

- `scope.run(fn)` registers the effects and watches created inside `fn`.
- `scope.activate()` starts them. Each effect runs on a microtask and records what it reads.
- `scope.deactivate()` stops them and runs their cleanups. A later `activate()` starts them fresh.
- `scope.dispose()` stops them for good and runs `onDispose` finalizers.

`effect(fn)` reruns when anything it read changes. `watch(source, callback)` tracks only `source` and gives you the current and previous values. Use `untracked(fn)` to read a signal without depending on it.

In React you rarely create scopes yourself: services get one from their injector, and `useSignalEffect` runs an effect for the lifetime of a component. In tests, `flushEffects(scope)` runs pending effects synchronously.

## Observing outside React

Outside React and services, subscribe to a signal directly. `asReadonly()` gives you a view that can be read and observed but not written, which is the one to export from the module that owns the state:

::example counter#readonly

::example counter#subscribe

`subscribe` delivers each settled value that differs from the last one. Pass `{ emitInitial: true }` to receive the current value first.

## Observables and RxJS

`@joinbud/interop` converts between signals and Observables:

::example observable#convert

## Related packages

- `@joinbud/store` adds structured stores, reactive maps and reactive sets. See [Resources and state](resources.md#stores).
- `captureSignalReads(fn)` records which signals a function reads. It is the building block for renderer integrations such as `useRenderValue`.

## API reference

- [`signal`](/docs/api/signals/signal), [`computed`](/docs/api/signals/computed), [`linkedSignal`](/docs/api/signals/linkedSignal)
- [`select`](/docs/api/signals/select), [`combine`](/docs/api/signals/combine), [`mergeSignals`](/docs/api/signals/mergeSignals)
- [`batch`](/docs/api/signals/batch), [`untracked`](/docs/api/signals/untracked), [`captureSignalReads`](/docs/api/signals/captureSignalReads)
- [`createReactiveScope`](/docs/api/signals/createReactiveScope), [`effect`](/docs/api/signals/effect), [`watch`](/docs/api/signals/watch), [`flushEffects`](/docs/api/signals/flushEffects)
- [`useSignalValue`](/docs/api/react/useSignalValue), [`useRenderValue`](/docs/api/react/useRenderValue), [`useSignal`](/docs/api/react/useSignal)
