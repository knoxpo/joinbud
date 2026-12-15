# Selecting and combining

`select`, `combine` and `mergeSignals` build read-only computed values for the shapes you need most: one field of a signal, a tuple of signals, or a record of signals. Each one sets up equality so that readers are notified only when the result really changes.

## When to use them

| Helper                            | Result                              | Use it to                                     |
| --------------------------------- | ----------------------------------- | --------------------------------------------- |
| `select(source, project, equal?)` | One projected value                 | Read one field of a large object signal       |
| `combine([a, b])`                 | A tuple `[a, b]`                    | Pass several values on together               |
| `combine([a, b], project)`        | One value calculated from the tuple | Derive one value from a fixed list of signals |
| `mergeSignals({ a, b })`          | A record `{ a, b }`                 | Build one object from named signals           |

All three are [computed values](computed.md) underneath. They are lazy, cached and read-only, and they track their inputs like any other computed value. Use `computed` directly for anything that does not fit these shapes.

## Select one field

`select(source, project)` applies `project` to the source value. Readers of the selection run only when the projected value changes, even if the source changes often:

::example signals-selecting#select

The optional third argument compares projected values. Without it, they are compared with `Object.is`, so a projection that builds a new object or array is never equal to the last one. Return a field that already exists, or pass a comparison.

## Combine signals into a tuple

`combine([a, b])` returns the current values as a tuple. The tuple keeps the same identity while every element is unchanged, compared with `Object.is`. Pass a projection as a second argument to turn the tuple into one value:

::example signals-selecting#combine

The projection result is compared with `Object.is`. To compare it differently, wrap it: `select(combine([a, b]), project, equal)`.

## Merge signals into a record

`mergeSignals({ a, b })` returns an object with one property per signal. Like `combine`, it keeps the same object while every property value is unchanged:

::example signals-selecting#merge

The keys are read once, when you call `mergeSignals`. To add or remove keys later, create a new merged signal.

## How they relate to the other kinds

- Because they are computed values, they stop a change from spreading when their result is equal. Put a `select` between a large, frequently written signal and the components that need one field of it.
- They are read-only. To write, write to the source signals.
- React's `useSignalValue` re-renders when a signal's identity changes. Stable tuples and records from `combine` and `mergeSignals` avoid re-renders when nothing changed.

## Pitfalls

- **New objects in a projection.** `select(user, (u) => ({ name: u.name }))` returns a new object on every change to `user`. Select the field itself, or pass a comparison.
- **Expensive projections.** A projection runs on every change to its source. Keep it cheap, or split the source into smaller signals.

## API reference

- [`select`](/docs/api/signals/select)
- [`combine`](/docs/api/signals/combine)
- [`mergeSignals`](/docs/api/signals/mergeSignals)
