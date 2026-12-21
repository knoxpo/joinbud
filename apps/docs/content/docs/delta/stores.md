# Stores

A **store** holds one structured object, such as settings, a form draft or a user profile, and gives a writable signal for any field inside it. Writing one field notifies only the readers of that field.

Imported from `@joinbud/delta/store`. The examples are [Stores, atoms and resources](/docs/examples/delta-state).

## Why a store

You could keep a whole object in one signal. Then every reader is told about every change: a component that shows the theme re-renders when the city changes. You could instead keep each field in its own signal, and lose the single object you save, send or reset. A store gives both: one object, and a signal per field.

## Creating and reading

[`store(initial)`](/docs/api/delta/store/store) takes a plain object. It is never mutated, and neither is any snapshot the store returns: a write copies the objects on the written path and shares everything else.

| Member                | Does                                                                                              |
| --------------------- | ------------------------------------------------------------------------------------------------- |
| `snapshot`            | A signal of the whole object. It keeps its identity until something changes                       |
| `field(...path)`      | A writable signal of the value at `path`, typed from the object. The same path returns the same handle |
| `patch(changes)`      | Replaces the given top-level properties as one change. Not a deep merge                            |
| `replace(next)`       | Replaces the whole object                                                                         |

::example delta-state#store

## Paths and copies

A path is a list of property names and array indexes, checked by TypeScript: `field('address', 'city')`, `field('lines', 0, 'quantity')`.

- Writing a field copies only the containers on its path. Readers of other fields, and of objects off the path, keep the same values and are not told.
- Reading through a missing parent gives `undefined`. Writing through one throws.

::example delta-state#store-identity

## Call sequence

Writing one field: the containers on its path are copied, and only that field's readers hear about it:

```mermaid
sequenceDiagram
  participant App
  participant F as field address city
  participant St as store
  participant C as readers of city
  participant T as readers of theme
  App->>F: set(Mumbai)
  F->>St: write at address.city
  St->>St: copy the root and address, share the rest
  St->>F: city changed
  F->>C: notify after the batch
  Note over T: theme kept its value, not notified
```

## States

A field handle reads and writes a path that can exist or not:

```mermaid
stateDiagram-v2
  [*] --> Present: field(path) on an existing path
  [*] --> Missing: a parent on the path is absent
  Present --> Present: set copies the path
  Present --> Missing: patch or replace removes a parent
  Missing --> Present: patch or replace adds the parent
  Missing --> Missing: read gives undefined, write throws
```

## When to use a store

- **Use a store** for one object with independent fields: settings, a profile, a form draft, a wizard's answers.
- **Use signals** for a few unrelated values.
- **Use a [collection](collections.md)** for many objects of the same shape, keyed by id, especially when you need totals, filters or order over them.
- **Use [atoms](atoms.md)** when the same state must exist once per owner, such as per request.
