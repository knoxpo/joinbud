# Agent guide

This page is for coding agents and the people who direct them. It states the rules of JoinBud Delta, the patterns to copy and the mistakes to avoid.

## Mental model

1. **Signals hold changing state.** Call a signal to read it. Write it with `set` or `update`. Code that reads a signal depends on it, and only that code updates. There are no dependency arrays.
2. **Derived values are lazy.** A `computed` runs when read and an input changed. It must be pure and synchronous: no writes, no `async`.
3. **Reactions need an owner.** `effect`, `watch` and `resource` are created inside `scope.run(...)` of a [scope](scopes.md), and stop when it is disposed.
4. **Lists of rows are collections.** Totals, filters, groups, sorting and joins over rows are collection views, maintained one changed row at a time. Do not recompute them over an array in a `computed`.

## Imports

| Need                                  | Import from                                           |
| ------------------------------------- | ----------------------------------------------------- |
| `signal`, `computed`, `batch`, scopes | `@joinbud/delta`                                      |
| Keyed rows and their views            | `@joinbud/delta/collections`                          |
| One structured object                 | `@joinbud/delta/store`                                |
| One value per owner                   | `@joinbud/delta/atoms`                                |
| Asynchronous data                     | `@joinbud/delta/resources`                            |
| All-or-nothing writes (experimental)  | `@joinbud/delta/transaction`                          |
| UI                                    | `@joinbud/delta-react`, `-preact`, `-vue`, `-angular` |

## Canonical patterns

### State and derived values

::example delta-quick-start#state

::example delta-quick-start#derived

### Effects in a scope

::example delta-scopes#scope

### Reading in React

::example delta-react#list

## Rules

- **Call write methods on the signal.** `count.set(1)`, never `const { set } = count`.
- **Never write inside a `computed`.** Derive the value instead, or write from an event handler, effect or action.
- **Never make a `computed` `async`.** Use a [resource](resources.md).
- **Create `effect`, `watch` and `resource` inside `scope.run`.** Outside a scope they throw.
- **Create collection views once, outside `computed`, `effect` and `watch`.** Inside, they would be rebuilt on every run, and creating one there throws.
- **Selectors read the row only.** A `filter`, `map` or `sum` selector that reads a signal never sees it change. Capture the value outside, or rebuild the view.
- **Never mutate a row.** Write through the collection: `patch`, `replace`, `upsert`.
- **Keep money in integer minor units.** `sum` is exact over safe integers and throws rather than round; use `sumBig` or `sumFloat` when that does not fit.
- **Batch related writes.** `batch` runs effects once at its end; it does not roll back. Use `transaction` only when a failure must undo the writes.
- **Do not mix graphs.** A `@joinbud/signals` or Preact Signals signal read inside a Delta computed is not tracked.

## Check your work

Run `joinbud delta explain` on changed files. It reports views created inside reactions, selectors that read signals, `async` computed values and writes inside a computed ([Devtools](devtools.md#joinbud-delta-explain)). When a value updates unexpectedly, `whyUpdated` from `@joinbud/delta/devtools` names the input that changed.
