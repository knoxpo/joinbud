# Comparison

This page compares JoinBud Delta with five libraries, point by point: what each one is, where Delta differs, and when to pick which. Every figure comes from [Performance](performance.md), measured on one machine with the commands named there. Libraries with no figure there were not measured, and this page gives none for them.

## Summary

|                                         | JoinBud Delta                           | alien-signals    | Preact Signals          | TanStack DB                     | MobX                         | Zustand                           |
| --------------------------------------- | --------------------------------------- | ---------------- | ----------------------- | ------------------------------- | ---------------------------- | --------------------------------- |
| State model                             | Signals on one graph                    | Signals          | Signals                 | Collections and live queries    | Observable objects           | One store object                  |
| How readers find their dependencies     | Tracked reads                           | Tracked reads    | Tracked reads           | Declared query                  | Tracked property reads       | Selector function                 |
| Derived values                          | Lazy, cached `computed`                 | Lazy `computed`  | Lazy `computed`         | Live queries                    | `computed`                   | Selectors, rerun on every change  |
| Totals over many rows                   | Maintained per changed row              | Recomputed       | Recomputed              | Maintained per changed row      | Recomputed                   | Recomputed                        |
| Sorting, grouping, joins                | Built in, incremental                   | No               | No                      | Built in, incremental           | No                           | No                                |
| Who owns effects                        | A scope you create and dispose          | Global           | Global                  | n/a                             | Global                       | n/a                               |
| Per-request state on a server           | A scope or atom store per request       | Hand-written     | Hand-written            | Hand-written                    | Hand-written                 | `createStore` plus a context      |
| Async data                              | `resource`, with cancellation           | No               | No                      | Sync with a backend             | No                           | No                                |
| Rollback of failed writes               | `transaction` (experimental)            | No               | No                      | Optimistic mutations            | No                           | No                                |
| Bindings                                | React, Preact, Vue, Angular             | None             | Preact, React           | Several                         | React and others             | React                             |

## Measured figures

| Comparison                                                       | JoinBud Delta | Other                 | Source                                            |
| ---------------------------------------------------------------- | ------------: | --------------------: | ------------------------------------------------- |
| Kernel, median of 15 workloads, Bun (× alien-signals)            |         0.80× | Preact Signals: 1.15× | [Kernel](performance.md#kernel)                   |
| Kernel, median of 15 workloads, Node.js (× alien-signals)        |         1.20× | Preact Signals: 1.61× | [Kernel](performance.md#kernel)                   |
| `where -> groupBy -> sum`, 100,000 rows, per update, Bun          |       0.38 µs | TanStack DB: 9.26 µs  | [Against TanStack DB](performance.md#against-tanstack-db) |
| `where -> groupBy -> sum`, 100,000 rows, per update, Node.js      |       0.70 µs | TanStack DB: 18.29 µs | [Against TanStack DB](performance.md#against-tanstack-db) |
| `orderBy desc -> limit 10`, 100,000 rows, per update, Bun         |      14.42 µs | TanStack DB: 70.58 µs | [Against TanStack DB](performance.md#against-tanstack-db) |
| `orderBy desc -> limit 10`, 100,000 rows, per update, Node.js     |      13.74 µs | TanStack DB: 61.20 µs | [Against TanStack DB](performance.md#against-tanstack-db) |

In the kernel benchmark 1.00× is alien-signals and lower is faster. MobX and Zustand were not measured.

## alien-signals

**What it is.** A minimal, fast signal kernel: `signal`, `computed` and `effect`.

**Where Delta differs.**

- Delta's kernel is in the same range: 0.80× alien-signals' median time in Bun, 1.20× in Node.js.
- alien-signals stops at the kernel. Delta adds scopes that own effects, stores, atoms, resources, collections, transactions, devtools and framework bindings on the same graph.

**Pick alien-signals** for the smallest possible kernel to build your own layer on. **Pick Delta** when you want that layer included.

## Preact Signals

**What it is.** Signals for Preact and React with the same core API as Delta: `signal`, `computed`, `effect`, `batch`.

**Where Delta differs.**

- **Reading and writing.** Preact Signals uses `count.value` for both. Delta reads with `count()` and writes with `count.set(v)` or `count.update(fn)`, so a read is never mistaken for a write.
- **Speed.** In the kernel benchmark Preact Signals' median was 1.15× alien-signals in Bun and 1.61× in Node.js; Delta's was 0.80× and 1.20×.
- **Ownership.** A Preact Signals `effect` is global until disposed by hand. A Delta effect belongs to a [scope](scopes.md), so a screen's or a request's effects stop together.
- **Lists.** A total over a list in Preact Signals is a `computed` that adds the whole list on every change. A Delta [collection](collections.md) keeps it with one subtraction and one addition per changed row.
- **Frameworks.** Delta has bindings for Vue and Angular as well as React and Preact, and does not patch the framework.

**Pick Preact Signals** for a Preact app that wants signals rendered straight into JSX text. **Pick Delta** for state shared across frameworks, servers and tests, or with large lists. [Migration](migration.md#from-preact-signals) lists the renames.

## TanStack DB

**What it is.** Client collections with live queries, maintained incrementally, plus sync with a backend and optimistic mutations.

**Where Delta differs.**

- **Same idea, different scope.** Both keep query results current per changed row. Delta does it with methods on the collection (`filter`, `groupBy`, `sum`, `sortBy`, `limit`, `join`); TanStack DB with a query builder.
- **Speed.** Per update at 100,000 rows, Delta measured 0.38 µs against 9.26 µs for `where -> groupBy -> sum` in Bun, and 14.42 µs against 70.58 µs for `orderBy desc -> limit 10`.
- **One graph.** Delta's collection views are signals, so a `computed`, an effect or a store field can read a view directly.
- **No sync.** Delta does not talk to a server, persist or apply optimistic mutations. Load data with a [resource](resources.md) or your own client, and write the results into a collection.

**Pick TanStack DB** when sync with a backend is the main job. **Pick Delta** when the data is already on the client and you want the fastest maintained views over it, together with the rest of your state.

## MobX

**What it is.** Observable objects, arrays and maps whose property reads are tracked; `computed` and `autorun` react to them.

**Where Delta differs.**

- **Explicit state.** MobX makes existing objects observable through proxies. Delta keeps state in explicit signals, [stores](stores.md) and collections; plain objects stay plain and immutable.
- **Lists.** A MobX `computed` over an observable array reruns over the whole array. Delta's collection views do work per changed row.
- **Ownership.** MobX reactions are global until disposed. Delta's belong to scopes.

**Pick MobX** to make an existing mutable object model reactive with few code changes. **Pick Delta** for immutable data, large lists, or many independent owners such as server requests.

## Zustand

**What it is.** One store object per module, read in React through selector functions.

**Where Delta differs.**

- **What reruns.** Zustand runs every subscribed selector after every store change, and a component re-renders when its selected value changes. Delta tracks which values each reader used, so only readers of a changed value run at all.
- **Derived values.** Zustand derives in selectors, which run again on each change. Delta's `computed` values are cached until an input changes.
- **Reading part of an object.** A Delta [store](stores.md) field handle gives what a Zustand selector gives, one property of a larger object, without rerunning anything when other properties change.
- **One store per module.** A Zustand store is a module singleton; per-request state needs `createStore` and a React context. In Delta, create an [atom store](atoms.md) or a scope per request.

**Pick Zustand** for a small React app that wants one store with no other concepts. **Pick Delta** when derived values, lists or several owners make selectors costly or awkward.
