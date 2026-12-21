# Signals and computed

Signals and computed values are the core of Delta; every other building block is made of them. A **signal** holds a value you write. A **computed value** derives a value from signals and other computed values, and caches it. This page covers both, every way to read and write them, and the rules that keep them consistent.

All of it is imported from `@joinbud/delta`. The examples are [Signals, subscriptions and computed values](/docs/examples/delta-signals).

## Signals

[`signal(initial, options?)`](/docs/api/delta/signal) creates a writable value. The signal is a function: call it to read.

::example delta-signals#signal

A writable signal has these members:

| Member                                | Does                                                                                              |
| ------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `count()`                             | Reads the value. Inside a computed, effect or watch, also makes it depend on `count`              |
| `count.peek()`                        | Reads the value without creating a dependency                                                     |
| `count.set(v)`                        | Replaces the value                                                                                |
| `count.update(f)`                     | Replaces the value with `f(current)`                                                              |
| `count.subscribe(listener, options?)` | Calls `listener` with each new value; returns an unsubscribe function                             |
| `count.asReadonly()`                  | Returns a read-only view: the same value, without `set` and `update`; the same view on every call |

Call the write methods on the signal: `count.set(1)`. Taking a method off the signal, as in `const { set } = count`, throws.

### Kinds of signal

Delta has two signal types, and every building block returns one of them:

- **`WritableSignal<T>`**: has `set`, `update` and `asReadonly`. Returned by `signal`, `linkedSignal`, a [store](stores.md) field and a writable [atom](atoms.md).
- **`ReadonlySignal<T>`**: read, `peek` and `subscribe` only. Returned by `computed`, `select`, `combine`, `mergeSignals`, `asReadonly()`, a derived atom, a [resource](resources.md)'s `state` and `value`, and collection reads such as `size`, `sum(...)` and `row(key)`.

Because they share one interface, any of them can be read inside a computed, passed to `watch` or `observe`, or rendered by a framework binding. Expose `asReadonly()` from a module when other code should read a value but only your functions should change it.

### Subscribing

`subscribe` is the plain callback API, for code outside the graph such as a logger or a non-reactive library. The listener is called after the outermost batch, once per batch, with the latest value. `emitInitial: true` also calls it once at once with the current value.

::example delta-signals#subscribe

A subscription keeps the signal, and every computed it depends on, observed until you call the returned function. Inside components, use the [framework bindings](react.md) instead, which subscribe and unsubscribe for you.

### Equality

A write that does not change the value notifies nobody. Values are compared with `Object.is` unless you pass `equal`. Use it for values compared by content, such as points or ranges, so a new object with the same content is not a change:

::example delta-signals#equal

`equal` must be pure and synchronous. It is also accepted by `computed`, `linkedSignal` and `select`.

## Computed values

[`computed(fn, options?)`](/docs/api/delta/computed) creates a read-only value calculated by `fn` from other signals. It is:

- **Lazy.** `fn` does not run until the value is first read.
- **Cached.** Later reads return the cached result while no input has changed.
- **Precise.** After an input changes, `fn` runs again on the next read, and only if an input's value really changed.

::example delta-signals#computed

### Dependencies

A computed depends on exactly the signals its last run read. Reads behind a condition are dependencies only while the condition holds:

::example delta-signals#dynamic

This is why there are no dependency lists to keep up to date. `joinbud delta explain` reports each computed as `static` or `dynamic` with the reason ([Devtools](devtools.md#joinbud-delta-explain)).

### Equality and cut-off

If a computed's new result is equal to its previous one, by `Object.is` or its `equal` option, its readers are not told and do not run. A computed that rounds a price, for example, stops changes below the rounding from going further.

### Errors

A computed that throws caches the error: every read rethrows it, without running again, until one of its inputs changes. Then the next read runs it again, and if it succeeds the value recovers.

::example delta-signals#errors

`subscribe` delivers values only, so it says nothing when a computed starts to fail. [`observe`](scopes.md#observing-failures) is told about failures and recoveries too.

### Rules inside a computed

A computed must be a pure, synchronous function of what it reads. Delta enforces this:

| Inside a computed                                        | Result                                                                                       |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Writing a signal                                         | Throws `A reactive computation cannot write a signal`. Write from events, effects or actions |
| An `async` function, or returning a promise              | Throws. Load asynchronous data with a [resource](resources.md)                               |
| A computed that reads itself, directly or through others | Throws with the path, such as `Reactive cycle: a -> b -> a`                                  |
| Creating a collection view                               | Throws: the view would be rebuilt on every run. Create views once, outside                   |

## Writes and batches

Writes apply at once: a read right after a write sees the new value, and so does every computed read after it. What is delayed is notification. [`batch(fn)`](/docs/api/delta/batch) runs `fn` and holds every notification until it returns, so listeners and effects run once for all of its writes, with the final values:

::example delta-quick-start#write

- Batches nest; notifications wait for the outermost one.
- `batch` returns what `fn` returns. A callback that returns a promise is rejected, because a batch must end synchronously.
- `batch` is not a transaction: if `fn` throws, the writes made before the throw stay. Use a [transaction](transactions.md) when they must be undone.

## Reading without depending

[`untracked(fn)`](/docs/api/delta/untracked) runs `fn` and records none of its reads as dependencies. `signal.peek()` does the same for one signal. Use them to read a value that should not cause a rerun, such as a label or a configuration flag inside a computed:

::example delta-signals#untracked

## Capturing reads for a renderer

[`captureReads(fn)`](/docs/api/delta/captureReads) runs a pure calculation and records which signals it read without subscribing to them. The result has the `value`, `isCurrent()` to test whether every read is still current, and `subscribe(notify)` to subscribe later. A renderer uses it so that a render it throws away costs nothing and a render it commits subscribes afterwards. `@joinbud/react` uses it; application code rarely needs it.

## Call sequence

What happens when a signal is written and a computed and an effect depend on it. The write only marks; the computed runs when it is read; the effect runs after the batch:

```mermaid
sequenceDiagram
  participant App
  participant S as signal price
  participant C as computed total
  participant E as effect
  App->>S: price.set(300)
  S->>C: mark maybe stale
  S->>E: mark and queue
  Note over S,E: no user code runs during the write
  App->>C: total()
  C->>S: did your version change?
  S-->>C: yes
  C->>C: run fn and cache the result
  C-->>App: new total
  E->>C: after the batch, read total
  C-->>E: cached total, fn does not run again
```

## States

A computed value moves between these states. A source signal is always current:

```mermaid
stateDiagram-v2
  [*] --> Unevaluated: computed(fn)
  Unevaluated --> Current: first read runs fn
  Current --> Stale: an input is written
  Stale --> Current: read, no input really changed, fn skipped
  Stale --> Current: read, fn runs, result cached
  Stale --> Failed: read, fn throws
  Failed --> Failed: read rethrows the cached error
  Failed --> Stale: an input is written
```

## Next

- [Scopes and effects](scopes.md): run code when values change, and stop it.
- [Derived values](derived.md): writable linked values, selections and combinations.
