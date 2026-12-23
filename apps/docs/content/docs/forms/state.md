# Node state

Every node in a form, from the root to a single field, exposes the same set of signals for its value, its edit history, its interaction policy and its validation. This page lists them, explains how they move through the tree, and covers baselines, reset and snapshots.

## The signals of a node

| Signal                           | Meaning                                                              | Direction |
| -------------------------------- | -------------------------------------------------------------------- | --------- |
| `value`                          | The current value, assembled from the children                       | Up        |
| `initialValue`                   | The accepted value that `modified` and `reset()` compare against     | Up        |
| `dirty`                          | The user edited this node or a descendant since the last acceptance  | Up        |
| `modified`                       | The value or the row order differs from the accepted one             | Up        |
| `touched`                        | The user left this node or a descendant (for example, on blur)       | Up        |
| `disabled`, `readonly`, `hidden` | Set on this node or an ancestor                                      | Down      |
| `status`                         | `'valid'`, `'invalid'`, `'pending'`, `'unvalidated'` or `'disabled'` | Up        |
| `valid`, `invalid`, `pending`    | Shortcuts for one `status` value                                     | Up        |
| `errors`                         | Issues attached to this node only                                    | None      |

"Up" means a container combines its children's state with its own; "down" means a node inherits its ancestors' state. Each one is a signal, so call it to read it, or subscribe to it. The [overview](index.md#how-state-flows) shows the whole tree with its state as you edit it.

Every node also has an `id` that stays the same for its whole life, and `isDisposed()`, which tells you whether the node has been removed from the form.

## Dirty, modified and touched

Write a node with `setValue`, and pass `{ source: 'user' }` when the edit comes from the user. Mark it touched with `markTouched()` when the user leaves the control. The [React bindings](react-bindings.md) do both for you.

::example forms#edit

`dirty` answers "has the user changed anything?", while `modified` answers "does the value differ from the accepted one?". They differ when the user changes a value and then changes it back:

| Operation                                    | `dirty`    | `modified`                       | `touched` |
| -------------------------------------------- | ---------- | -------------------------------- | --------- |
| User edits, then restores the original value | Stays true | Becomes false                    | Preserved |
| Program edits or loads data                  | Preserved  | Compared with the accepted value | Preserved |
| Successful save, or `commitBaseline()`       | Cleared    | Cleared                          | Preserved |
| `reset()`                                    | Cleared    | Cleared                          | Cleared   |

Use `dirty` to warn about unsaved work, and `modified` to enable a Save button only when something would change. `markDirty()` and `markTouched(false)` set the flags by hand.

::demo data-form-state Edit the name, change it back, write it from code, accept it and reset it. An edit that is changed back stays dirty but is no longer modified, a write from code changes only modified, and commitBaseline() keeps touched while reset() clears it.

## Disabled, read-only and hidden

`setDisabled`, `setReadonly` and `setHidden` set a policy on a node and all its descendants:

::example forms-lifecycle#inherit

- **Disabled** nodes take no part in validation: their rules don't run and their status is `'disabled'`. Their values stay in the form value, and a root schema still sees them.
- **Read-only** nodes keep validating. The React bindings refuse user edits to them, while code can still call `setValue`.
- **Hidden** nodes keep their values and validation. The flag tells the bindings to render the control with the `hidden` attribute.

## Baselines and reset

The baseline is the accepted state of a node: its value and its row order. `modified` compares against it, and `reset()` returns to it.

::example forms-lifecycle#baseline

- `commitBaseline()` accepts the current values. A successful [submit](submitting.md) does this for you. Call it yourself after loading data that should count as saved.
- `reset()` restores the accepted values and rows and clears `dirty` and `touched`. Rows that still exist keep their nodes; removed rows come back with their old IDs as new nodes.
- Both work on any node, not only the root. Committing a group accepts that group's values and leaves the rest of the form as it was.

## Snapshots

`snapshot()` serializes the form's plain data, node IDs, row order, baseline and interaction flags. Pass it as the `snapshot` option when you build the form elsewhere, for example in the browser after server rendering, to keep the same logical identities:

::example forms-lifecycle#snapshot

`restore(snapshot)` applies a snapshot to a live form with the same root ID. It throws, and leaves the form unchanged, when the snapshot's baseline does not match the form's structure, for example when a baseline ID belongs to a node of a different shape.

Snapshots are for plain data. `snapshot()` throws if the form holds a value that isn't plain JSON, such as a `File` or a `Date`, or a [sensitive field](field.md#sensitive-fields).

## Pitfalls

- An edit is any change to a value or to the disabled flag, by the user or by code. Each one advances the form's revision and resets validation results: see [Validation](validation.md#when-validation-runs).
- `errors` only holds a node's own issues. To show "something in this section is wrong", read `invalid` or `status` on the section.
- Call methods on the node: `field.setValue(next)`, `rows.append(row)`. A method taken off its node, as in `onClick={field.reset}` or `onChange={field.setValue}`, loses it; write `onClick={() => field.reset()}`. The node's signals (`field.value`, `field.errors` and the rest) follow the [signal rule](../signals/writable.md#call-methods-on-the-signal).
- Reading a disposed node throws `FORM_NODE_DISPOSED`. Rows removed from an [array](array.md) and branches replaced in a [variant](variant.md) or [nullable](nullable.md) node are disposed of.

## API reference

- [`FormNode`](/docs/api/forms/FormNode), [`FormStatus`](/docs/api/forms/FormStatus), [`EditOptions`](/docs/api/forms/EditOptions)
- [`FormActions`](/docs/api/forms/FormActions), [`FormSnapshot`](/docs/api/forms/FormSnapshot)
