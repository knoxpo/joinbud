# How it works

JoinBud Delta is one dependency graph. Every piece of state, whether a signal, a store field, an atom, a resource or a collection row, is a node in it, and every derived value and effect is a node that reads other nodes. This page explains how a change travels through the graph, what each building block is for and why Delta has several of them.

## The graph

There are three kinds of node:

| Kind         | What it is                                              | Created by                                                                                                                              |
| ------------ | ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| **Source**   | Holds a value that you write                            | [`signal`](signals.md#signals), a [store](stores.md) field, an [atom](atoms.md) instance, a [collection](collections.md) row            |
| **Derived**  | Computes a value from other nodes and caches it         | [`computed`](signals.md#computed-values), [`linkedSignal`, `select`, `combine`](derived.md), collection views such as `filter` or `sum` |
| **Reaction** | Runs code for its side effect when what it read changes | [`effect`, `watch`](scopes.md#effects), `subscribe`, `observe`, [resources](resources.md) and the framework bindings                    |

Edges are never declared. While a derived value or reaction runs, Delta records every node it reads; that list becomes its dependencies. They are recorded again on every run, so a value that reads `discount` only when `member()` is true depends on `discount` only while `member()` is true. This is called dynamic dependency tracking, and it is why there are no dependency arrays.

## What happens on a write

A write such as `price.set(300)` does two things.

**1. Push: mark, don't compute.** The source walks the nodes that read it, and the nodes that read those, and marks each one _maybe stale_. No user code runs during this walk; it only sets flags and queues the reactions it reaches. That is why a write is cheap and synchronous: `price()` right after `price.set(300)` returns 300.

**2. Pull: recompute on read.** A stale derived value recomputes only when something reads it. Before running its function, it checks the version numbers of the nodes it read last time. If none of them actually changed, for example because an upstream computed recomputed to an equal value, it keeps its cached value without running.

Three guarantees follow from this push-then-pull design:

- **Lazy.** A derived value that nobody reads never runs, however often its inputs change.
- **Glitch-free.** In a diamond (`a` feeds `b` and `c`, and both feed `d`), `d` runs once, after both `b` and `c` are current. It never sees one new input and one old one.
- **Cut-off on equality.** A derived value whose new result is equal to the old one (by `Object.is`, or by its `equal` option) does not change its version, so everything below it stays valid and nobody is notified.

::demo delta-graph Write quantity and see which functions ran. A write runs total once although both of its inputs changed, notice does not run while shipping stays equal, and nothing runs until something reads it.

## When reactions run

Reactions are the eager end of the graph. A write queues the reactions it reached; after the outermost [`batch`](signals.md#writes-and-batches) ends, they run, each pulling the values it needs. A reaction runs at most once per flush however many of its inputs changed.

- `subscribe` listeners and `observe` callbacks run right after the outermost batch, synchronously.
- `effect` and `watch` are delivered by their [scope](scopes.md)'s scheduler, a microtask by default, and `flushEffects(scope)` runs them at once.

## Scopes own reactions

Derived values clean up after themselves: a computed nobody reads holds no subscriptions. Reactions do not, because they keep running until told to stop. So every effect, watch, resource and collection view belongs to a [scope](scopes.md), created inside `scope.run(...)`. The scope starts them when it is activated and stops them when it is deactivated or disposed.

There is no global root scope. Two server requests that each create their own scope cannot share reactions by accident, and disposing a scope leaves nothing subscribed and nothing leaking.

## How collections keep aggregates per row

A plain `computed(() => rows().reduce(...))` adds up every row whenever any row changes. For 100,000 rows that is 100,000 additions per edit. A [collection](collections.md) avoids that.

Each write to a collection produces a **change set**: the net inserts, updates and removes of the batch, each with the row's previous and current value. Every view built on the collection receives the change set and applies only that:

| View                      | Work for one changed row                                |
| ------------------------- | ------------------------------------------------------- |
| `filter(predicate)`       | Call the predicate on the new row; add, keep or drop it |
| `map(project)`            | Call the projection on the new row                      |
| `sum`, `count`, `average` | Subtract the old row's contribution, add the new one    |
| `groupBy(key).sum(...)`   | The same, in the row's old group and its new group      |
| `sortBy(compare)`         | Binary search for the row's new position                |
| `join(other, ...)`        | Visit the matching rows on the other side               |

Views chain: `items.filter(...).groupBy(...).sum(...)` passes a change set down the chain, each step handing on only what changed for it. So the cost of an edit depends on the number of changed rows, not the number of rows. At 100,000 rows, 2,000 single-row edits with a read of the total took 0.47 ms in Bun against 199.44 ms for a full scan ([Performance](performance.md#collections)).

A view is built on its first read and released a tick after its last reader leaves, so a view nobody reads costs nothing to keep current.

## Why several building blocks

Everything could be written with signals and computed values. The other building blocks exist because some shapes of state are common, and each has a cheaper or safer way to be held:

| You have                                                  | Use                                               | Because                                                                  |
| --------------------------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------ |
| One value: a count, a flag, a selected id                 | [`signal`](signals.md)                            | The smallest node: one value, one version                                |
| A value calculated from others                            | [`computed`](signals.md#computed-values)          | Cached, lazy and recalculated only when an input changed                 |
| A writable value that must reset when another changes     | [`linkedSignal`](derived.md#linked-values)        | Keeps a user's choice until its source makes it invalid                  |
| One part of a large value, or several values as one       | [`select`, `combine`, `mergeSignals`](derived.md) | Readers are told only when their part changes                            |
| One structured object with independent fields             | [`store`](stores.md)                              | A field write copies one path and notifies only that field's readers     |
| The same state needed once per request, test or tab       | [atoms](atoms.md)                                 | One description, an independent instance per atom store                  |
| Data loaded asynchronously                                | [`resource`](resources.md)                        | Loading, error and value as state, with cancellation of superseded loads |
| Many rows of the same shape, with totals, groups or order | [`collection`](collections.md)                    | Views maintained per changed row instead of recomputed over every row    |
| Writes that must all happen or none                       | [`transaction`](transactions.md)                  | Rolls back every Delta write if the callback throws                      |
| Side effects: DOM, network, logging                       | [`effect`, `watch`](scopes.md)                    | Run after changes, owned and stopped by a scope                          |

All of them are nodes in the same graph, so they mix freely: a computed can read a store field, a collection sum and an atom, and an effect can follow that computed.
