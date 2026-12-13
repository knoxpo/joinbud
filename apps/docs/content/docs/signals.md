# Signals

`@joinbud/signals` is the reactive core of Joinbud. A signal holds one value. Reading it inside a computation records a dependency, and writing it invalidates exactly the computations that read it. Form fields, resource status, store snapshots and route state are all signals, so everything on this page applies to them too.

## Reading and writing

Create a writable signal with `signal(initial)`. Call it to read, and use `set` or `update` to write:

::example counter

- `signal()` reads and, inside a computation, records the read.
- `peek()` reads without recording a dependency. `untracked(fn)` does the same for everything `fn` reads.
- `set(value)` replaces the value. Writes are compared with `Object.is` by default, and an equal write keeps the existing reference and notifies nobody. Pass `{ equal }` in the options to supply your own comparison.
- `update(fn)` derives the next value from the previous one.
- `asReadonly()` returns a stable read-only view. Export that and keep the writable signal private to the module that owns the state.
- `subscribe(observer)` delivers each settled value that differs from the last one delivered. Pass `{ emitInitial: true }` to receive the current value first. The returned function unsubscribes, and calling it twice is harmless.

Signals hold values by reference. To change an object or array, write a new one; mutating the stored value in place does not notify anyone.

## Derived values

`computed(fn)` is lazy and memoized. It runs only when read, records the signals it actually read on that run and reruns only when one of them changes. Branches matter: if a computation stops reading a signal, changes to that signal no longer rerun it.

```ts
import { computed, signal } from '@joinbud/signals';

const quantity = signal(2);
const price = signal(125);
const total = computed(() => quantity() * price());
```

Computations and equality functions must be synchronous and must not write signals; a write during either is reported as an error. A computation that throws caches its error and recovers when one of its inputs changes. Reading a computed value from inside itself reports the cycle.

Joinbud includes helpers for common shapes of derived state:

| Helper                                  | Result                                                                                                 |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `select(source, project, equal?)`       | One projected value, with optional custom equality                                                     |
| `combine([a, b], project?)`             | A tuple of values read in order, optionally projected                                                  |
| `mergeSignals({ a, b })`                | A read-only record that reuses the previous object while every value is equal                          |
| `linkedSignal({ source, computation })` | A writable value that is recomputed when its source changes, but can be overridden manually in between |

A linked signal suits selections that depend on a list: when the list changes, the computation receives the previous source and value and can keep a still-valid choice or pick a replacement. Manual writes never flow back into the source. When TypeScript cannot infer the output type from the callback, pass both type arguments, for example `linkedSignal<string[], string>(...)`.

## Batching

Writes apply immediately, and a read always sees consistent derived values, even in the middle of a batch. `batch(fn)` only delays notifications: observers run once, after the outermost batch ends, and see the settled values. If the batch throws, the writes made before the error are kept and observers still settle before the error is rethrown. Batches cannot extend across an `await`.

## Effects and scopes

Effects run external work in response to signal changes, so they always belong to an owner. A `ReactiveScope` from `createReactiveScope()` is that owner:

1. Register effects and watches synchronously inside `scope.run(() => { ... })`.
2. Call `scope.activate()`. Each effect runs on a microtask and records its dependencies.
3. `scope.deactivate()` detaches subscriptions and runs cleanups in reverse order. A later `activate()` starts fresh.
4. `scope.dispose()` also runs `onDispose` finalizers. Disposal is final.

`effect(fn)` reruns when anything it read changes. `watch(source, callback)` tracks only `source` and calls `callback(current, previous)` untracked, which is the right choice when the callback reads other signals you do not want to depend on.

Each scope has its own queue. Effect runs are deduplicated per microtask, and `flushEffects(scope)` drains the queue synchronously, which is useful in tests. Errors from effects go to the scope's `onError` option once the queue drains; `flushEffects` reports them synchronously instead.

The example below keeps an invoice preview and an audit log alive only while an editor scope is active:

::example reactivity

In React components you rarely create scopes yourself: services get a scope from their injector, and the React hooks manage subscriptions for you. See [Dependency injection](dependency-injection.md) and [React](react.md).

## Capturing reads

`captureSignalReads(fn)` runs a function once and records which signals it read, returning the value and a subscription that fires when any of them changes. The React adapter's `useRenderValue` is built on it, and you can use it to write integrations for other renderers.

## Related packages

- `@joinbud/store` adds structured stores, reactive maps and reactive sets on top of signals. See [Resources and state](resources.md#stores).
- `@joinbud/interop` converts between signals and Observables. See [Resources and state](resources.md#observables).

## API reference

- [`signal`](/docs/api/signals/signal), [`computed`](/docs/api/signals/computed), [`linkedSignal`](/docs/api/signals/linkedSignal)
- [`select`](/docs/api/signals/select), [`combine`](/docs/api/signals/combine), [`mergeSignals`](/docs/api/signals/mergeSignals)
- [`batch`](/docs/api/signals/batch), [`untracked`](/docs/api/signals/untracked), [`captureSignalReads`](/docs/api/signals/captureSignalReads)
- [`createReactiveScope`](/docs/api/signals/createReactiveScope), [`effect`](/docs/api/signals/effect), [`watch`](/docs/api/signals/watch), [`flushEffects`](/docs/api/signals/flushEffects)
- [`WritableSignal`](/docs/api/signals/WritableSignal), [`ReadonlySignal`](/docs/api/signals/ReadonlySignal), [`ReactiveScope`](/docs/api/signals/ReactiveScope)
