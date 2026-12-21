# Resources

A **resource** loads asynchronous data, such as an HTTP response or a file, for a reactive source, and exposes it as state: whether it is loading, the last value and the last error. When the source changes, the load in flight is cancelled and a new one starts.

Imported from `@joinbud/delta/resources`. The examples are [Stores, atoms and resources](/docs/examples/delta-state).

## Why a resource

A computed cannot be `async`: it must return its value synchronously. Loading inside an effect works, but you then write the loading flag, the error and the result into signals by hand, and must make sure a slow response for an old source does not overwrite a fast one for the new source. A resource does all of that.

## Creating one

[`resource({ source, load })`](/docs/api/delta/resources/resource) must be created inside `scope.run(...)`. It belongs to that scope: it starts loading once the scope is active and cancels its load when the scope stops.

| Option   | What it is                                                                                                                                                                     |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `source` | A tracked read, such as a signal of an id. A changed value starts a new load and cancels the current one                                                                       |
| `load`   | `(source, { abortSignal }) => value or promise`, run untracked. Pass `abortSignal` to `fetch` so cancelling stops the request; it is undefined on a host without `AbortSignal` |

::example delta-state#resource

## Reading it

| Member     | Gives                                                                                         |
| ---------- | --------------------------------------------------------------------------------------------- |
| `state`    | A signal of `{ status, value, error }`, where `status` is `'loading'`, `'ready'` or `'error'` |
| `value`    | A signal of the last loaded value, `undefined` until the first load finishes                  |
| `reload()` | Loads again for the current source, cancelling a load in flight                               |

While a new load runs, `state().value` still holds the previous value, so a screen can keep showing old data with a loading indicator instead of going blank. A result that arrives after its load was cancelled is dropped.

::example delta-state#resource-state

## Call sequence

A resource whose source changes while a load is in flight:

```mermaid
sequenceDiagram
  participant App
  participant Src as source customerId
  participant R as resource
  participant L as load
  App->>R: scope.run(resource(...)), then activate()
  R->>L: load(C1, abortSignal)
  App->>Src: set(C2)
  Src->>R: source changed
  R->>L: abort the C1 load
  R->>L: load(C2, abortSignal)
  L-->>R: late C1 result, dropped
  L-->>R: C2 result
  R-->>App: state ready, value C2
```

## States

The `status` of `state()`:

```mermaid
stateDiagram-v2
  [*] --> loading: scope active, first load starts
  loading --> ready: load resolves
  loading --> error: load rejects or throws
  loading --> loading: source changes, previous load cancelled
  ready --> loading: source changes or reload
  error --> loading: source changes or reload
  ready --> [*]: scope stops
  error --> [*]: scope stops
  loading --> [*]: scope stops, load cancelled
```

## What it does not do

There is no cache, retry, deduplication or persistence. Add them in `load`: look the value up in your own cache before fetching, or wrap the fetch in a retry. For server data with caching and invalidation across an application, use a data library and write its results into Delta state.

## When to use a resource

- **Use a resource** for data that depends on reactive state and must follow it: the customer for the selected id, the results for the current search.
- **Use an effect** for asynchronous work that does not produce state, such as saving.
- **Use a [collection](collections.md)** to hold many loaded rows: load them with a resource or your own client, then write them in with `replaceAll`.
