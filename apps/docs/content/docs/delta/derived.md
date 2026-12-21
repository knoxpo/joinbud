# Derived values

A [`computed`](signals.md#computed-values) covers most derived state. Delta adds four helpers for shapes that come up often and are easy to get wrong with a plain computed: a value the user can change but that must reset when something else changes, one part of a larger value, and several values read as one.

All four are imported from `@joinbud/delta`. The examples are [Linked, selected and combined values](/docs/examples/delta-derived).

| Helper                      | Returns          | Use it for                                                 |
| --------------------------- | ---------------- | ---------------------------------------------------------- |
| `linkedSignal`              | Writable signal  | A choice that follows a source but can be overridden       |
| `select(source, project)`   | Read-only signal | One part of a value, so readers ignore changes to the rest |
| `combine([a, b], project?)` | Read-only signal | Several values as one tuple, or a projection of them       |
| `mergeSignals({ a, b })`    | Read-only signal | Several values as one record                               |

## Linked values

A computed is read-only; a signal never resets. [`linkedSignal`](/docs/api/delta/linkedSignal) is between the two: a writable signal whose value is recomputed whenever its **source** changes. A manual `set` holds until then.

It takes three options:

| Option        | What it is                                                                                                                              |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `source`      | A tracked read. When its value changes, the linked value is recomputed                                                                  |
| `computation` | `(source, previous) => value`, run untracked. `previous` holds the old source and the value held for it, or is undefined the first time |
| `equal`       | Equality of linked values, as for `signal`                                                                                              |

Because `computation` sees the previous value, it can keep a user's choice when it is still valid and reset it only when it is not:

::example delta-derived#linked

Typical uses: the selected size of a product whose sizes can change, the current page of a list whose filter can change, a form field's draft that resets when the record it edits changes.

## Selections

[`select(source, project, equal?)`](/docs/api/delta/select) reads one part of a value. Readers of the selection are told only when that part changes, by `Object.is` or by `equal`. Use it when a large value changes often but a reader needs one piece of it.

## Combinations

[`combine(sources)`](/docs/api/delta/combine) reads several signals as one tuple. The tuple keeps its identity while every item is unchanged, so a reader that compares by reference, such as a memoised component, sees no change. With a second argument, `combine(sources, project)` passes the tuple to `project` and returns its result.

[`mergeSignals(sources)`](/docs/api/delta/mergeSignals) does the same with a record of signals, returning one object that keeps its identity while every value is unchanged. It is a snapshot of current values, not a merge of event streams.

::example delta-derived#select

## Call sequence

How a linked signal follows its source and holds a manual write:

```mermaid
sequenceDiagram
  participant App
  participant Src as source sizes
  participant L as linkedSignal chosen
  App->>L: chosen()
  L->>Src: read the source
  L->>L: computation(list, undefined)
  L-->>App: first size
  App->>L: chosen.set(L)
  L-->>App: L, held until the source changes
  App->>Src: sizes.set(new list)
  Src->>L: mark stale
  App->>L: chosen()
  L->>L: computation(new list, previous)
  L-->>App: L if still offered, otherwise the first size
```

## States

A linked signal is either following its source or holding a manual write:

```mermaid
stateDiagram-v2
  [*] --> Following: first read runs computation
  Following --> Following: source changes, computation runs again
  Following --> Overridden: set or update
  Overridden --> Overridden: set or update again
  Overridden --> Following: source changes, computation runs with the previous value
```

`select`, `combine` and `mergeSignals` are computed values, so they move through the [computed states](signals.md#states).

## Which one to use

- A value calculated from others, never written: `computed`.
- A value calculated from a source, but writable by the user until the source changes: `linkedSignal`.
- One property of a whole-object signal: `select`. If you also write that property, hold the object in a [store](stores.md) and use a field handle instead: a write then copies only that path.
- Several values passed somewhere as one: `combine` for a tuple or a projection, `mergeSignals` for a record.
