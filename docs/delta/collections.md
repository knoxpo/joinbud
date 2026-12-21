# Collections

A collection holds rows by key and keeps derived views up to date one changed row at a time. Runnable code: [`apps/delta-docs-examples/collections.ts`](../../apps/delta-docs-examples/collections.ts).

```ts
import { collection } from '@joinbud/delta/collections';

const items = collection({ key: (item: Item) => item.id, initial: rows });
```

Keys are strings or finite numbers and never change; a key change is a `remove` plus an `insert`.

## Writing

| Call                          | Does                                                         |
| ----------------------------- | ------------------------------------------------------------ |
| `insert(row)`                 | Adds; an existing key throws                                 |
| `upsert(row)`                 | Adds or replaces                                             |
| `replace(key, row)`           | Replaces an existing row; the row's own key must match       |
| `patch(key, changes)`         | Shallow-merges into an existing row                          |
| `remove(key)`                 | Removes; returns whether the row existed                     |
| `clear()`, `replaceAll(rows)` | Resets; `replaceAll` validates every row before applying any |

Each call is one batch. Rows are treated as immutable: write through these calls, never by mutating a row object.

## Reading

| Read                           | Gives                                                                                    |
| ------------------------------ | ---------------------------------------------------------------------------------------- |
| `get(key)`                     | The row now, untracked                                                                   |
| `row(key)`, `field(key, name)` | A signal of one row or one property; `undefined` while absent                            |
| `size`, `snapshot`             | Signals of the count and of the rows as an array, the same array until something changes |
| `subscribeRow(key, notify)`    | Be told when one row changes, without a signal per row (for adapters and long lists)     |
| `subscribeDelta(listener)`     | The net changes of each batch: insert, update, remove per key                            |

## Operators

Every operator returns another live view or a signal.

| Operator                                                              | Maintenance per changed row                                            |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `filter(predicate)`, `map(project)`                                   | One call of the function                                               |
| `sum`, `sumBig`, `sumFloat`, `count`, `average`                       | Subtract the old contribution, add the new                             |
| `groupBy(key).sum(...)`, `.count()`, `.sumBig(...)`, `.sumFloat(...)` | The same, in the old and the new group                                 |
| `distinct(selector)`                                                  | A count per value                                                      |
| `min(selector)`, `max(selector)`                                      | Constant, except removing the only row with the extreme, which rescans |
| `sortBy(compare)`                                                     | Binary search and an array move; ties are broken by key                |
| `limit(count, offset)`                                                | Rebuilds the window of a sorted view                                   |
| `join(other, on, otherOn)`, `leftJoin(...)`                           | The matching rows on the other side                                    |

Selectors must depend on the row only. A selector that reads a signal does not see it change; capture the value outside, or create the collection with `{ strict: true }` to make such a read an error. `joinbud delta explain` reports it statically.

Views build on first read and are released a tick after their last subscriber leaves. They also belong to the scope running when they were created and stop with it, or with `view.dispose()`. Never create one inside a `computed`, `effect` or `watch`: that throws, because it would be rebuilt on every run.

## Failures

A selector that throws does not stop the write or other views. Its view, and every view built on it, throws that error when read and keeps its last good rows; the next change recomputes it and it recovers if the selector stops throwing.

## Transactions (experimental)

```ts
import { transaction } from '@joinbud/delta/transaction';

transaction(() => {
  stock.patch('BOLT', { onHand: 3 });
  orders.insert(order); // if this throws, the patch above is undone
});
```

Writes inside are applied as they happen, so reads inside see them, including aggregates. If the callback throws, every Delta write it made is undone before anyone is notified. Transactions do not nest, and they are synchronous. One known limit: after a rollback, an effect whose inputs were touched can run once more with the restored values. Runnable: [`transactions.ts`](../../apps/delta-docs-examples/transactions.ts).
