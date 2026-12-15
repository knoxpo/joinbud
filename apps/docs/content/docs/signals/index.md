# Signals

A signal is a value that tells the code that reads it when it changes, so derived values and effects stay up to date on their own. `@joinbud/signals` is the reactive core of Joinbud: form fields, resource status, stores and route state are all built from signals, so what you learn here applies everywhere.

The idea in one sentence: **read a signal and you depend on it; write it and exactly its readers update.** There are no dependency arrays and no selectors to keep in sync.

## Your first signal

Create a signal with an initial value. Call it to read; use `set` or `update` to write:

::example counter#basics

Writes are compared with `Object.is`. Writing the value a signal already holds notifies nobody. [Writable signals](writable.md) covers equality, read-only views and subscriptions.

## The reactive graph

Every signal, computed value and effect is a node in a graph. Edges point from the values that are read to the code that reads them. Joinbud records the edges while your code runs, so you never declare them.

There are three kinds of node:

- **Sources** hold values you write: [`signal`](writable.md) and [`linkedSignal`](linked.md).
- **Derived values** calculate from other nodes and cache the result: [`computed`](computed.md), and the helpers built on it, [`select`, `combine` and `mergeSignals`](selecting.md).
- **Observers** do something when values change: [effects and watches](effects.md), `subscribe` listeners and React components.

Here is the graph behind a small cart, with two sources, one derived value and three observers:

```mermaid
flowchart LR
  quantity[quantity signal] --> total[total computed]
  price[unitPrice signal] --> total
  total --> badge[CartTotal component]
  total --> autosave[autosave effect]
  quantity --> stock[watch on quantity]
```

In code, the derived part of that graph looks like this. The helpers on the last lines are covered in [selecting and combining](selecting.md):

::example reactivity#derived

## How a change propagates

A write travels through the graph in two phases: **push dirty, then pull values.**

1. **Push.** When you write a signal with a new value, it tells the nodes that read it. A computed value that is being observed marks itself dirty and passes the message on. Observers are queued. No calculation runs yet.
2. **Pull.** Each queued observer then checks whether anything it read really changed. That check reads the dirty computed values, which recalculate only now, and only if one of their own inputs changed. An observer runs again only if a value it read is different.

```mermaid
sequenceDiagram
  participant You
  participant Q as quantity
  participant T as total
  participant E as autosave effect
  You->>Q: set(3)
  Q->>T: mark dirty
  T->>E: queue a rerun
  Note over E: on the next microtask
  E->>T: did you change?
  T->>Q: read quantity()
  T-->>E: yes, new total
  E->>E: cleanup, then run again
```

This has some useful consequences:

- **Nothing is wasted.** A computed value that nobody reads never recalculates. A computed value that recalculates to an equal result stops the change there, and its observers do not run.
- **Reads are consistent.** When two computed values share an input, an observer that reads both sees them updated together, and runs once.
- **Timing depends on the observer.** `subscribe` listeners and React hooks are checked synchronously, at the end of the write, or at the end of the outermost [batch](batching.md). Effects and watches run on a microtask, in the queue of their [scope](scopes.md).

## Using signals in React

Signals don't have to live inside components. Define them in a module, or in a service (see [Dependency injection](../dependency-injection/index.md)), and read them from any component that needs them:

::example signals-react#state

Components read signals through hooks, and re-render only when what they read changes. Outside React, the same signals are read by calling them and observed with `subscribe`:

::tabs React=signals-react#read | Without React=signals-react#outside

`useSignalValue(signal)` subscribes to one signal. `useRenderValue(() => ...)` runs a calculation and subscribes to every signal it reads. Here, `CartBadge` re-renders when the item count changes, but not when only the prices do.

For state that belongs to one component, `useSignal(initial)` works like `useState`, except that the value is a signal you can pass around:

::example signals-react#local

To run an effect for as long as a component is mounted, use `useSignalEffect`. See [Effects in React](effects.md#effects-in-react).

> Calling `count()` directly in render returns the current value, but does not subscribe the component. Read signals in components through the hooks.

## Effects and scopes

Effects connect signals to the outside world: logging, timers, network requests. Every effect belongs to a **scope**, which decides when it runs and when it stops:

::example reactivity#scope

[Effects and watchers](effects.md) explains the difference between `effect` and `watch`. [Scopes and ownership](scopes.md) explains activation and disposal.

## Pages in this section

| Page                                    | Covers                                                     |
| --------------------------------------- | ---------------------------------------------------------- |
| [Writable signals](writable.md)         | `signal`, `set`, `update`, equality, read-only views       |
| [Computed values](computed.md)          | `computed`: laziness, caching, dynamic dependencies        |
| [Linked signals](linked.md)             | `linkedSignal`: writable values that reset with a source   |
| [Selecting and combining](selecting.md) | `select`, `combine`, `mergeSignals`                        |
| [Effects and watchers](effects.md)      | `effect`, `watch`, cleanup, `untracked`, `flushEffects`    |
| [Batching](batching.md)                 | `batch`: one notification for several writes               |
| [Scopes and ownership](scopes.md)       | `createReactiveScope`, `captureSignalReads`, the lifecycle |
| [Observables and RxJS](observables.md)  | `toSignal`, `toObservable`, `toRxObservable`               |

## Related packages

- `@joinbud/store` adds structured stores, reactive maps and reactive sets. See [Resources and state](../resources/index.md#stores).
- `@joinbud/resource` loads async data into signals. See [Resources and state](../resources/index.md#resources).

## API reference

- [`signal`](/docs/api/signals/signal), [`computed`](/docs/api/signals/computed), [`linkedSignal`](/docs/api/signals/linkedSignal)
- [`select`](/docs/api/signals/select), [`combine`](/docs/api/signals/combine), [`mergeSignals`](/docs/api/signals/mergeSignals)
- [`batch`](/docs/api/signals/batch), [`untracked`](/docs/api/signals/untracked), [`captureSignalReads`](/docs/api/signals/captureSignalReads)
- [`createReactiveScope`](/docs/api/signals/createReactiveScope), [`effect`](/docs/api/signals/effect), [`watch`](/docs/api/signals/watch), [`flushEffects`](/docs/api/signals/flushEffects)
- [`useSignalValue`](/docs/api/react/useSignalValue), [`useRenderValue`](/docs/api/react/useRenderValue), [`useSignal`](/docs/api/react/useSignal), [`useSignalEffect`](/docs/api/react/useSignalEffect)
