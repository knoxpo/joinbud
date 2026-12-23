# Signals

A signal is a value that tells the code that reads it when it changes, so derived values and effects stay up to date on their own. `@joinbud/delta` is the reactive core of Joinbud: form fields, resource status, stores and route state are all built from signals, so what you learn here applies everywhere.

The idea in one sentence: **read a signal and you depend on it; write it and exactly its readers update.** There are no dependency arrays and no selectors to keep in sync.

## Your first signal

Create a signal with an initial value. Call it to read; use `set` or `update` to write:

::example counter#basics

Writes are compared with `Object.is`. Writing the value a signal already holds notifies nobody. [Writable signals](writable.md) covers equality, read-only views and subscriptions.

## The reactive graph

Every signal, computed value and effect is a node in a graph. Edges point from the values that are read to the code that reads them. Joinbud records the edges while your code runs, so you never declare them.

There are three kinds of node:

```layers The reactive graph, from what you write to what reacts
# Sources | Hold the values you write
- [signal](writable.md): A value that changes when you set it
- [linkedSignal](linked.md): A value you can set, which resets when its source changes
# * Derived values | Calculate from other nodes, and cache the result
- [computed](computed.md): Any calculation from other signals
- [select](selecting.md): One field or projection of a signal
- [combine](selecting.md): Several signals as a tuple
- [mergeSignals](selecting.md): Several signals as a record
# Observers | Do something when values change
- [effect](effects.md): Runs again when any value it read changes
- [watch](effects.md): Tracks one source, and receives the new and the previous value
- [subscribe](writable.md): Calls a listener synchronously, without an owner
- [React components](../react.md): Render again when a signal they read through a hook changes
```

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

::demo framework-graph Change a cart and see which computed values recalculate and which effects run. A computed value with the same result stops the change, and a computed value that nobody reads does no work.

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

| Page                                    | Covers                                                   |
| --------------------------------------- | -------------------------------------------------------- |
| [Writable signals](writable.md)         | `signal`, `set`, `update`, equality, read-only views     |
| [Computed values](computed.md)          | `computed`: laziness, caching, dynamic dependencies      |
| [Linked signals](linked.md)             | `linkedSignal`: writable values that reset with a source |
| [Selecting and combining](selecting.md) | `select`, `combine`, `mergeSignals`                      |
| [Effects and watchers](effects.md)      | `effect`, `watch`, cleanup, `untracked`, `flushEffects`  |
| [Batching](batching.md)                 | `batch`: one notification for several writes             |
| [Scopes and ownership](scopes.md)       | `createReactiveScope`, `captureReads`, the lifecycle     |
| [Observables and RxJS](observables.md)  | `toSignal`, `toObservable`, `toRxObservable`             |

## Related packages

- `@joinbud/store` adds structured stores, reactive maps and reactive sets. See [Resources and state](../resources/index.md#stores).
- `@joinbud/resource` loads async data into signals. See [Resources and state](../resources/index.md#resources).

## API reference

- [`signal`](/docs/api/delta/signal), [`computed`](/docs/api/delta/computed), [`linkedSignal`](/docs/api/delta/linkedSignal)
- [`select`](/docs/api/delta/select), [`combine`](/docs/api/delta/combine), [`mergeSignals`](/docs/api/delta/mergeSignals)
- [`batch`](/docs/api/delta/batch), [`untracked`](/docs/api/delta/untracked), [`captureReads`](/docs/api/delta/captureReads)
- [`createReactiveScope`](/docs/api/delta/createReactiveScope), [`effect`](/docs/api/delta/effect), [`watch`](/docs/api/delta/watch), [`flushEffects`](/docs/api/delta/flushEffects)
- [`useSignalValue`](/docs/api/react/useSignalValue), [`useRenderValue`](/docs/api/react/useRenderValue), [`useSignal`](/docs/api/react/useSignal), [`useSignalEffect`](/docs/api/react/useSignalEffect)
