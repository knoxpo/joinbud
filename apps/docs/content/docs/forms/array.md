# Arrays

An array is an ordered list of rows that the user can add, remove and reorder, where every row keeps its own node, state and identity as it moves. Invoice lines, order items and lists of contacts are arrays.

## When to use an array

Use `array(item)` when each item has its own controls and the list changes while the user edits it. The item descriptor can be anything: a [field](field.md) for a list of tags with one input each, or a [group](group.md) for rows with several columns.

If one control edits the whole list, such as a multi-select, use `field<string[]>()` instead. See [Fields](field.md#how-fields-relate-to-other-nodes).

## Example

Rows are added with `append`, `prepend` or `insert`, which return the new row's node. `at(index)` reads a row, and `controls()` lists them all:

::example forms-shapes#array

| Method                                    | Effect                                                 |
| ----------------------------------------- | ------------------------------------------------------ |
| `append`, `prepend`, `insert(index, v)`   | Add a new row and return its node                      |
| `removeAt(index)`, `remove(id)`           | Remove a row and dispose of its node                   |
| `move(from, to)`, `swap(a, b)`            | Reorder rows; each row keeps its node and state        |
| `replaceAt(index, v)`                     | Replace one row with a new node                        |
| `replaceAll(values)`, `setValue`, `clear` | Replace every row with new nodes                       |
| `reconcile(values, { key })`              | Match rows by a business key and keep the matched ones |

## Row identity

A row's node is created once and follows the row. Moving or swapping rows changes their positions but keeps each node, with its `id`, its touched flag and its validation messages. Replacing rows creates new nodes and disposes of the old ones:

```mermaid
flowchart LR
  subgraph start[Start]
    s0[0: Hosting, node A]
    s1[1: Setup, node B]
  end
  subgraph moved[After move 1 to 0]
    m0[0: Setup, node B]
    m1[1: Hosting, node A]
  end
  subgraph replaced[After setValue]
    r0[0: Setup, node C]
    r1[1: Hosting, node D]
  end
  s0 --> m1
  s1 --> m0
  moved --> replaced
```

Writing the whole list, even with equal values, creates fresh rows:

::example forms-shapes#array-replace

Using a disposed node, for example a handle you kept from before the replacement, throws `FORM_NODE_DISPOSED`. Check `node.isDisposed()` if a handle may be stale.

## Merging server data

When you load the list again from a server, use `reconcile(values, { key })` rather than `setValue`. It matches rows by a unique business key, keeps matched rows with their state, creates rows for new keys and removes the rest. Here the server returns the invoice lines in a new order, with one new line; the desk row the user edited survives, still marked as touched:

::example forms#reconcile

Every key must be a non-empty string or a finite number, and unique on both sides. Otherwise `reconcile` throws and leaves the list as it was.

## How arrays relate to other nodes

- The array's `value` is assembled from its rows, in order. `dirty`, `touched` and `status` summarize them.
- Moving rows changes the array's `modified` state, because the order differs from the accepted one. Moving them back clears it.
- [`reset()`](state.md#baselines-and-reset) restores the accepted rows. Rows that still exist keep their nodes; removed rows come back with their old IDs but as new nodes.
- In React, render rows with `key={row.id}`. See [React bindings](react-bindings.md#lists-of-rows).

## Pitfalls

- `setValue`, `replaceAll` and `patchValue` on a parent group rebuild every row, even if most values are unchanged. Touched flags, messages and React component state for those rows are lost. Edit single rows through their nodes, or use `reconcile`.
- Indexes shift when rows move. Hold on to the node or its `id`, not the position.
- Pass `{ source: 'user' }` to row operations triggered by the user, so the array becomes dirty.

## API reference

- [`array`](/docs/api/forms/array)
- [`ArrayControls`](/docs/api/forms/ArrayControls)
