# Records

A record is a dictionary of child nodes whose keys are data rather than code, so the user or the server decides which keys exist. Translations by locale, prices by currency and custom labels are records.

## When to use a record

Use `record(item)` when each entry needs its own control and state, but you can't list the keys in advance. If the keys are fixed, use a [group](group.md): it gives each key its own type and lets TypeScript check the names.

Every entry of a record uses the same item descriptor, so all values have the same shape.

## Example

`put(key, value)` adds an entry, or updates it if the key exists. `remove(key)` deletes it. `controls()` returns the entry nodes, keyed like the value:

::example forms-shapes#record

The contact preferences on the [overview](index.md#node-kinds) use a record for free-form labels.

## How records relate to other nodes

- Records and groups both produce objects. A group's keys come from the descriptor and never change; a record's keys come from the value.
- `put` on an existing key keeps that entry's node and updates its value, so its state survives. `remove` disposes of the entry's node.
- `setValue` on a record keeps the entries whose keys remain, updates their values, and creates or disposes of the others.
- Records and [arrays](array.md) both hold a changing number of children. Use an array when order matters and items can move; use a record when entries are looked up by key.

## Pitfalls

- `remove` throws for a key that doesn't exist. Check `key in record.controls()` first if you aren't sure.
- `controls()` is a signal. Read it inside a component or computed value to update when keys are added or removed.
- Any string is a valid key, including `__proto__` and `constructor`, so you can use user input as keys safely.

## API reference

- [`record`](/docs/api/forms/record)
- [`NodeFor`](/docs/api/forms/NodeFor)
