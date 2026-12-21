# ADR-28: Delta change, snapshot and ownership semantics

- Status: Accepted (subscription and scope rules built in M1, collection rules in M3; two items below deferred)
- Scope: `packages/delta`
- Source: Delta PRD §4.3, §6.1, §6.2, §7, §8, D-03, D-09, D-14

## Built in M1

- A write is synchronous. `subscribe` listeners run after the outermost `batch`, in subscription order, untracked. A listener that writes is settled in a later round of the same flush; 1,000 rounds is an error.
- A listener sees a value only when it differs from the last one it was given, under the node's own equality. `A -> B -> A` inside one batch publishes nothing (TX-02).
- A failing listener does not stop the others; the write throws the error, or an `AggregateError` for several. If the batch callback itself throws and listeners fail too, an `AggregateError` carries the callback's error first and then the listeners'; nothing is dropped.
- `effect` and `watch` belong to the scope that was running when they were created. They start on `activate`, stop on `deactivate` or `dispose`, and are delivered by the scope's scheduler: a promise microtask by default, `flushEffects(scope)` for deterministic tests. Tests never await a microtask to observe an effect.
- A scope with a `parent` is disposed with it and removes its registration when disposed first.
- Signals and computed values are not registered with a scope. An unobserved computed holds no subscription on its inputs and is reclaimed by the garbage collector.

## Built in M3

- An operator (`filter`, `map`, `sum`, `groupBy`, …) is owned by the scope running when it was created, or lives until `dispose()`. Disposing a view disposes the views derived from it. Creating one inside a computed, effect or watch callback throws: it would be rebuilt on every run.
- A mutation inside a computed is rejected before any row changes.
- Operators consume raw changes immediately, so a read inside a batch is current. Public `subscribeDelta` listeners receive net changes per key after the outermost batch. Rows are compared by identity: insert then remove of an absent key is nothing, and putting the same row object back is nothing. The per-batch buffer exists only while such a listener does.
- One revision counter per table, a JavaScript number. `fromRevision` and `toRevision` are local and not durable.
- `row(key)` and `field(key, property)` handles are cached for present keys of a built view and dropped on remove. A handle for an absent key is not cached, so probing keys retains nothing; it still follows the key when it appears.
- Selectors and predicates run untracked: a mutation, and the first build of a view, never subscribe their caller to what a selector reads.
- An operator builds from its upstream on first read, not on creation. A table releases its state and its upstream subscription when its last consumer leaves.
- **Failure.** A selector that throws does not stop the mutation or other operators. Its operator, and every view downstream of it, reports that error on read and keeps its last good rows; the next upstream change recomputes it in full and it recovers if the selector no longer throws (TX-06).
- **Order.** A collection iterates in insertion order and `replaceAll` adopts the order it is given. A filtered or mapped view iterates in the order rows entered it, which is not the source order once a row has left and come back. A defined order is `sortBy` (M4).
- `snapshot()` is the same array until a row changes. It is typed `readonly` but not frozen: freezing a 100,000-element array costs 20 ms on JavaScriptCore.

## Strict selectors (built)

`collection({ strict: true })` makes every operator of that collection, and of every view derived from it, fail when a selector, predicate or group function reads a signal. The operator then behaves like any failed operator: it and its downstream views throw `A collection selector read a signal…` on read, and other operators are unaffected. `peek()` is allowed. Without `strict` such a read is silently untracked and the result goes stale when the signal changes.

How: the selector runs under a throwaway tracker and any dependency it collects is the violation. No kernel change and nothing on the signal read path. Measured at 100,000 rows: no difference per update on either engine (113–184 ns per patch with or without); first build of `filter -> sum` 6.2–7.3 ms without against 8.3–9.2 ms with on JavaScriptCore, within noise on V8. It is opt-in because the package has no development build to hang it on; making it the default is a one-line change if the build cost is acceptable.

## Release when unobserved (accepted by the owner, built)

A view is always released by `dispose()` or the disposal of its scope. It is also released earlier under this rule:

1. Applies to derived views only (`filter`, `map`, aggregates), never to the source collection.
2. A view counts its subscribers: subscriptions to any of its signals (`size`, `snapshot`, `row`, `field`, a scalar aggregate) and `subscribeDelta` listeners. A built view derived from it keeps its table maintained, because that view's table listens to it.
3. When the count falls from one to zero, release is scheduled for the next microtask and cancelled if a subscriber arrives first. This absorbs unmount-then-remount and a computed switching branches.
4. A view that never had a subscriber is never released automatically. Code that only calls `get()` or reads `sum()` outside an effect keeps its O(1) reads instead of rebuilding from every row each time.
5. A released view rebuilds from its upstream on the next read or subscription, at O(n). Handles obtained earlier stay valid.

What "released" means: the view drops its row cells, handle caches and its subscription to its table. A table with no remaining listener drops its rows and its own upstream subscription, so an unused chain unwinds to the source.

Consequences worth knowing:

- A view rebuilt by a plain read after a release is in the state of rule 4 again: it stays built until it next loses a last subscriber.
- A handle cached before a release is not returned by `row(key)` afterwards (the cache was cleared), but it still reads correctly.
- `dispose()` now also invalidates the view's cached signal values, so a read after disposal throws instead of returning a stale number.

How: `onLiveness(signal, watcher)` in `graph.ts`, internal. A watched computed carries one flag bit; the watcher sits in a `WeakMap`, so no signal gains a field. The check is inside the two branches that already handle a computed's first and last subscriber, not on a read or a write. Rejected: releasing immediately at zero (thrashes), and an idle timeout (needs a host timer, which the core does not use).

Test: `collections.test.ts` "COL-14 ADR-28 release".
