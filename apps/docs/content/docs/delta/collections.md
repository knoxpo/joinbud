# Collections

A **collection** holds many rows of the same shape, keyed by id, and keeps every view derived from them, such as filters, totals, groups, sorted lists and joins, up to date **one changed row at a time**. It is the part of Delta built for large lists: an invoice with 100,000 lines, a table of orders, a feed.

Imported from `@joinbud/delta/collections`. The examples are [Collections, groups, sorting and joins](/docs/examples/delta-collections).

## Why collections

With a signal of an array, a total is `computed(() => lines().reduce(...))`. Change one line and the computed adds up every line again; filtering, grouping or sorting the list also starts from scratch. The cost of an edit grows with the size of the list.

A collection records what each write changed, and every view applies only that change: a `sum` subtracts the changed row's old amount and adds its new one, a `filter` tests only the changed row, a sorted view moves only that row. The cost of an edit depends on how many rows changed, not on how many there are. At 100,000 rows, 2,000 single-row edits each followed by reading the total took 0.47 ms in Bun, against 199.44 ms for a full scan ([Performance](performance.md#collections)).

## Creating a collection

[`collection({ key, initial?, strict? })`](/docs/api/delta/collections/collection) creates a writable collection:

| Option    | What it is                                                                                                 |
| --------- | ---------------------------------------------------------------------------------------------------------- |
| `key`     | Extracts a row's key: a string or a finite number. `1` and `'1'` are different keys                        |
| `initial` | First rows; their keys must be unique                                                                      |
| `strict`  | Makes every selector of this collection and its views throw if it reads a signal ([Selectors](#selectors)) |

::example delta-collections#collection

Two rules hold for every row:

- **Keys never change.** To give a row a new key, `remove` it and `insert` it again.
- **Rows are immutable.** Never change a row object in place; write through the collection, which compares the old and new row to know what changed.

## Writing

| Call                  | Does                                                                                                            |
| --------------------- | --------------------------------------------------------------------------------------------------------------- |
| `insert(row)`         | Adds a row; an existing key throws                                                                              |
| `upsert(row)`         | Adds the row, or replaces the row with the same key                                                             |
| `replace(key, row)`   | Replaces an existing row; a missing key, or a row with a different key, throws                                  |
| `patch(key, changes)` | Shallow-merges `changes` into an existing row                                                                   |
| `remove(key)`         | Removes a row; returns whether it existed                                                                       |
| `clear()`             | Removes every row                                                                                               |
| `replaceAll(rows)`    | Makes the collection exactly `rows`, as the smallest set of changes. Every row is checked before any is applied |

::example delta-collections#writes

Wrap several writes in [`batch`](signals.md#writes-and-batches) to notify once, or in a [transaction](transactions.md) to undo them all if one throws. To load data from a server, `replaceAll` with the response: unchanged rows produce no change at all.

## Reading

A collection, and every view derived from it, can be read in these ways:

| Read                        | Gives                                                                                            |
| --------------------------- | ------------------------------------------------------------------------------------------------ |
| `get(key)`                  | The row now, untracked: for event handlers and other code outside the graph                      |
| `row(key)`                  | A signal of one row, `undefined` while absent                                                    |
| `field(key, name)`          | A signal of one property of one row                                                              |
| `size`                      | A signal of the row count                                                                        |
| `snapshot`                  | A signal of every row as an array, the same array until something changes. Rebuilding it is O(n) |
| `subscribeRow(key, notify)` | A callback when one row changes, appears or leaves, with no signal created per row               |
| `subscribeDelta(listener)`  | The net changes of each batch ([Change sets](#change-sets))                                      |

::example delta-collections#reads

For a list in a UI: render from `snapshot` when it is mostly displayed, and give each row its own `subscribeRow` (or `useDeltaRow` in React) when rows are edited one by one. `row(key)` is the one to use inside computed values and effects.

## Operators

Operators create views. A view is itself a read-only collection, or for aggregates a read-only signal, so views chain:

::example delta-collections#operators

### Filtering and projecting

| Operator             | Gives                                                             | Work per changed row |
| -------------------- | ----------------------------------------------------------------- | -------------------- |
| `filter(predicate)`  | The rows for which `predicate` is true, in the order they entered | One predicate call   |
| `map(project)`       | One projected row per row, under the same key                     | One projection call  |
| `distinct(selector)` | One row per distinct value, `{ key, count }`                      | A count per value    |

### Aggregates

| Operator                         | Gives                                                                                         | Work per changed row                                                      |
| -------------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `count()`                        | A signal of the row count; the same signal as `size`                                          | Constant                                                                  |
| `sum(contribution)`              | An exact total over safe integers, 0 when empty. Reading it throws `RangeError` on overflow   | Subtract old, add new                                                     |
| `sumBig(contribution)`           | A `bigint` total, for values past the safe integer range                                      | Subtract old, add new                                                     |
| `sumFloat(contribution)`         | A floating-point total, recomputed from every row each 65,536 changes to bound rounding drift | Subtract old, add new                                                     |
| `average(contribution)`          | Total divided by count, `null` when empty                                                     | Subtract old, add new                                                     |
| `min(selector)`, `max(selector)` | The smallest or largest value, `null` when empty                                              | Constant, except removing the only row holding the extreme, which rescans |

Keep money in integer minor units, such as cents or paise, and use `sum`: it is exact and throws rather than round. Use `sumFloat` only for measurements where rounding is acceptable.

### Grouping

`groupBy(key)` groups rows by a string or number, then one of `.sum(...)`, `.sumBig(...)`, `.sumFloat(...)` or `.count()` gives a collection with one row per group: `{ key, count, value }`. A changed row updates its old group and its new group; a group with no rows left disappears. In a grouped `sum`, a total that leaves the safe integer range is `NaN` rather than an error.

### Ordering and windows

| Operator                | Gives                                                                              | Work per changed row       |
| ----------------------- | ---------------------------------------------------------------------------------- | -------------------------- |
| `sortBy(compare)`       | The same rows in `compare` order; ties are broken by key, so the order is total    | A binary search and a move |
| `limit(count, offset?)` | `count` rows from `offset` of a sorted view. Reading it on an unsorted view throws | Rebuilds the window        |

`sortBy(...).limit(...)` is how to show the top 10, or one page of a long list, without sorting on every change.

## Joins

`join(other, on, otherOn)` is an inner equijoin: one row `{ left, right }` for each pair of rows whose join values are equal. Repeated join values multiply, as in SQL. `leftJoin` also keeps each row of this collection that has no match, with `right: undefined`.

A joined row's key is [`joinKey(leftKey, rightKey)`](/docs/api/delta/collections/joinKey), or `joinKey(leftKey)` for a left-join row without a match. When the first match for such a row arrives, the placeholder leaves; when the last match goes, it comes back.

::example delta-collections#joins

A change on either side costs the number of matching rows on the other side. Patching a department matched by 2,000 items took 0.280 ms in Bun ([Performance](performance.md#collections)).

## Change sets

`subscribeDelta(listener)` delivers, after each outermost batch, the net change of every key: `insert` with the `current` row, `remove` with the `previous` row, or `update` with both. Changes that cancel out within a batch, such as an insert followed by a remove, are not delivered. Each change set carries `fromRevision` and `toRevision`. Use it to mirror a collection elsewhere, write an audit log or sync to a server.

::example delta-collections#changes

## Selectors

Every function you pass to an operator, whether a predicate, projection, contribution, key or comparison, must be a pure function of the row. A selector that reads a signal does not see that signal change: the view is never told, and its rows go stale. Instead:

- Capture the value outside, and create the view again when it changes.
- Or create the collection with `strict: true`, so such a read throws. It costs about 10 ns per selector call.
- `joinbud delta explain` reports it before the code runs (`DELTA-002`, [Devtools](devtools.md#joinbud-delta-explain)).

## Lifetime of a view

- A view is built the first time it is read, and kept current while something reads or subscribes to it.
- A tick after its last reader leaves, it releases its rows; the next read rebuilds it.
- A view belongs to the scope running when it was created and stops with it. Outside a scope it lives until `dispose()`, which also stops the views derived from it.
- Creating a view inside a `computed`, `effect` or `watch` throws, because it would be rebuilt on every run. Create views once, next to the collection.

## Failures

A selector that throws does not stop the write or the other views. Its view, and every view built on it, throws that error when read and keeps its last good rows. The next change upstream recomputes it in full.

::example delta-collections#failures

## Call sequence

One patch flowing through `filter`, `groupBy` and `sum`. Each step receives only the changed row:

```mermaid
sequenceDiagram
  participant App
  participant C as collection items
  participant F as filter active
  participant G as groupBy department sum
  participant R as readers
  App->>C: patch(A, quantity 3)
  C->>C: change set, update A with previous and current
  C->>F: update A
  F->>F: predicate on the new row, A stays in
  F->>G: update A
  G->>G: subtract A's old amount, add its new one
  G->>R: notify after the batch
  Note over C,G: the work depends on the changed rows, not on the row count
```

## States

Every view, from `filter` to a joined collection, goes through these states:

```mermaid
stateDiagram-v2
  [*] --> Cold: operator called, nothing built
  Cold --> Live: first read builds it from upstream
  Live --> Live: upstream change applied per row
  Live --> Failed: a selector throws
  Failed --> Live: next upstream change recomputes in full
  Live --> Released: a tick after the last reader leaves
  Released --> Live: read again, rebuilt
  Live --> Disposed: dispose, or the owning scope stops
  Released --> Disposed: dispose, or the owning scope stops
  Disposed --> [*]
```

## When to use a collection

- **Use a collection** for many rows of one shape with an id, especially when you need totals, groups, sorting, paging or joins over them, or edit them one at a time.
- **Use a signal of an array** for a short list that is always replaced as a whole.
- **Use a [store](stores.md)** for one object.
