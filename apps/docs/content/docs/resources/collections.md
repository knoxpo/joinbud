# Reactive maps and sets

`reactiveMap` and `reactiveSet` are collections whose keys, values, membership and size are tracked separately, so a change to one entry wakes up only the code that reads it. Use them for records keyed by id.

## When to use them

- You keep many records by id, such as products a user has opened, and components each show one record.
- You track membership, such as the ids in a wishlist or the rows selected in a table.
- A [store](store.md) with an object or array of records would notify every reader on every change.

For a small, fixed set of fields, use a store. For server data you fetch, use a [resource](resource.md); a map is for records you add and remove yourself.

## Reactive maps

`reactiveMap<K, V>(entries?)` works like a `Map`, but its reads are signals. `get` and `has` are methods that track one key. `size`, `keys` and `entries` are signals:

::example state-collections#map

`set` replaces a value. If the new value is the same, by `Object.is`, nothing is notified. Values are not watched inside, so replace an object to change it, as with store snapshots. `delete` returns whether the key was present, and `clear` removes every entry in one batch.

## What each read tracks

| Read        | Notifies when                                    |
| ----------- | ------------------------------------------------ |
| `get(key)`  | That key's value changes, or the key is removed  |
| `has(key)`  | That key is added or removed                     |
| `size()`    | The number of entries changes                    |
| `keys()`    | A key is added or removed. Value updates keep it |
| `entries()` | Anything changes, including a value              |

A read of a key that is not in the map keeps no record of it. It reruns when any key is added or removed, and from then on follows that key alone once it exists. Probing many absent keys therefore costs no memory.

So a list that renders `keys()` and lets each row read `get(id)` re-renders only the row whose value changed:

::example state-collections#tracking

## Reactive sets

`reactiveSet<T>(values?)` tracks membership. `has(value)` tracks one member, `values` and `size` are signals, and the members keep their insertion order:

::example state-collections#set

## How it relates to the other pieces

- Maps and sets are built on [signals](../signals/index.md), like stores, so you read them in components with `useSignalValue` or in [computed signals](../signals/computed.md).
- Create them in a [service](store-services.md), like a store, so each owner gets its own.
- To fill a map from the server, write the loaded records into it from an [action](actions.md) result, or keep the list in a [resource](resource.md) and use the map only for local edits.

## Pitfalls

- **Iterating `entries()` for one record.** `entries()` changes on every update. Read `get(id)` instead.
- **Mutating a stored value.** `get(id).price = 10` notifies nobody. Call `set(id, { ...product, price: 10 })`.
- **Module-level collections.** As with stores, a collection in a module is shared by every test and every server request.

## API reference

- [`reactiveMap`](/docs/api/store/reactiveMap), [`ReactiveMap`](/docs/api/store/ReactiveMap)
- [`reactiveSet`](/docs/api/store/reactiveSet), [`ReactiveSet`](/docs/api/store/ReactiveSet)
