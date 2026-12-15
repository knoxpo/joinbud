# Observables and RxJS

`@joinbud/interop` converts Observables into signals and signals into Observables, so you can use RxJS streams and other push-based sources with Joinbud. Both directions are owned by a reactive scope, which decides when the subscription starts and when it ends.

## When to use it

- Use `toSignal` when a library hands you an Observable, such as a WebSocket stream or an RxJS pipeline, and you want to read its latest value in components, computed values and effects.
- Use `toObservable` when code expects an Observable, and you want it to follow a signal.
- Use `toRxObservable` from `@joinbud/interop/rxjs` when you need a real RxJS `Observable` with `pipe` and operators.

If you only need to react to a signal in your own code, you don't need an Observable: use an [effect](effects.md) or `subscribe`.

## The short version

::example observable#convert

Every conversion takes an `owner` scope. Nothing subscribes until the owner is active, and everything ends when the owner is disposed. See [scopes and ownership](scopes.md).

## From an Observable to a signal

`toSignal(observable, { owner, initialValue })` returns a read-only signal. It holds `initialValue` until the first value arrives, then the latest value:

::example signals-observables#to-signal

`toSignal` accepts any object with a `subscribe(observer)` method that returns something with `unsubscribe()`. RxJS Observables and Subjects fit that shape.

The signal also has a `status` signal and an `error` signal. When the stream completes or fails, the last value stays readable:

::example signals-observables#status

```mermaid
stateDiagram-v2
  [*] --> idle
  idle --> active: owner activates
  active --> complete: stream completes
  active --> error: stream fails
  active --> idle: owner deactivates
  complete --> idle: owner deactivates
  error --> idle: owner deactivates
  idle --> disposed: owner is disposed
  disposed --> [*]
```

Each activation subscribes again and resets `error`. Deactivating the owner unsubscribes. Values that arrive after the stream completed, failed or was unsubscribed are ignored.

## From a signal to an Observable

`toObservable(signal, { owner })` returns an Observable that emits the signal's value:

::example signals-observables#to-observable

How it emits:

- When the owner activates, each subscriber receives the current value, then each settled change. Several writes in one [batch](batching.md) produce one value.
- While the owner is inactive, nothing is emitted. Each new activation emits the current value again, even if it did not change.
- If reading the signal throws, for example a computed value that fails, subscribers receive `error` and are unsubscribed.
- Disposing the owner completes every subscriber. Subscribing after disposal completes at once.

`toRxObservable` from `@joinbud/interop/rxjs` behaves the same way and returns an RxJS `Observable`, so you can call `pipe` with any RxJS operator.

## How it relates to the other kinds

- The signal from `toSignal` is an ordinary read-only signal. Read it in [computed values](computed.md), effects and React hooks like any other.
- `toObservable` is built on `subscribe`, so it emits only values that differ, using the signal's equality.
- Both register their work with the owner's `onActivate` and `onDispose`, like an effect does.

## Pitfalls

- **An owner that is never activated.** `toSignal` keeps its initial value, and `toObservable` emits nothing. Activate the owner, or use one that is activated for you, such as a service's scope.
- **Expecting a value after deactivation.** A deactivated owner unsubscribes from the stream, and `status()` is `'idle'`. The last value stays readable but is no longer updated.
- **Repeated values on reactivation.** `toObservable` emits the current value each time the owner activates. Use the RxJS `distinctUntilChanged` operator if that matters.

## API reference

- [`toSignal`](/docs/api/interop/toSignal), [`ObservableSignal`](/docs/api/interop/ObservableSignal)
- [`toObservable`](/docs/api/interop/toObservable)
- [`toRxObservable`](/docs/api/interop/rxjs/toRxObservable)
