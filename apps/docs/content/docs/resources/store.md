# Defining a store

A store holds one plain object of client state as frozen snapshots, with derived values you select from it and actions that change it. Use it for state that your app owns and the server does not have yet.

## When to use a store

- Several related values change together, such as the lines and coupon of a cart, or the step and address of a checkout.
- Several components read different parts of the same state, and each should re-render only for its part.
- You want one place that lists every way the state can change.

For one independent value, a [writable signal](../signals/writable.md) is simpler. For data that comes from the server, use a [resource](resource.md). For an editable form with validation and touched state, use [forms](../forms/index.md).

## State, derived values and actions

A store has three parts:

- **State**: the object you pass to `store(initial)`. `state()` returns the current snapshot.
- **Derived values**: `select(fn)` returns a read-only signal computed from the state, cached until the state changes.
- **Actions**: functions you write that call `patch`. They are the only code that changes the state.

Here is a shopping cart:

::example state-store#define

`store()` takes a plain object, created with `{}` or `Object.create(null)`. An array or a class instance throws a `TypeError`. Give the store a type argument, such as `store<Cart>(...)`, so optional and union fields keep their full types.

## Updating with patch

`patch` takes an object with the keys to change, or a function that receives the current snapshot and returns one. It publishes a new snapshot with those keys replaced:

::example state-store#patch

- Keys you don't name keep the same object references, so selections that read them don't recompute their result.
- If every value you pass is already in the state, by `Object.is`, nothing is published.
- Each snapshot is frozen with `Object.freeze`. Assigning to `state().coupon` throws a `TypeError` in strict mode.

## Immutable nested updates

Only the top level of a snapshot is frozen. Objects and arrays inside it can still be mutated, but a mutation changes nothing the store can see, so nothing is notified. Replace nested values with copies instead:

::example state-store#nested

The same rule applies to arrays: write `[...state.lines, line]` or `state.lines.filter(...)`, not `state.lines.push(line)`. Typing nested arrays as `readonly` makes TypeScript catch most mistakes.

## Batching with action

Each `patch` notifies subscribers on its own. `store.action(fn)` runs `fn` in a [batch](../signals/batching.md), so several patches reach subscribers as one change, and returns what `fn` returns:

::example state-store#action

Use `action` when one user operation changes several keys in separate steps. A single `patch` with several keys is already one change.

## How an update flows

```mermaid
sequenceDiagram
  participant Action
  participant Store
  participant Selection
  participant Reader as Component or effect
  Action->>Store: patch changed keys
  Store->>Store: publish a new frozen snapshot
  Store->>Selection: state changed
  Selection->>Selection: recompute, compare with last result
  Selection-->>Reader: notify only if the result changed
```

Every update produces a new snapshot. Selections then decide, one by one, whether their own result changed. That is why a component that reads `itemCount` does not re-render when only the coupon changes.

## How it relates to the other pieces

- A store is built on [signals](../signals/index.md): `state` is a read-only signal, and selections are [computed signals](../signals/computed.md).
- A [resource](resource.md) can read store state in its `params`, so changing the store loads new server data. See the [overview](index.md#how-they-connect).
- A store usually lives in a [service](store-services.md), which decides who shares it.

## Pitfalls

- **Mutating a snapshot.** `state().lines.push(...)` changes the array in place and notifies nobody. Always patch with a new value.
- **Storing server data.** A copy of a server response in a store goes stale. Keep it in a resource, and keep only the user's choices, such as filters or a selected id, in the store.
- **Exporting a store from a module.** A module-level store is shared by every test and every server request. Create it in a service factory instead.
- **Selecting inside a component.** `select` creates a new computed signal each time you call it. Create selections next to the store, once.

## API reference

- [`store`](/docs/api/store/store), [`Store`](/docs/api/store/Store)
- [`batch`](/docs/api/signals/batch), [`computed`](/docs/api/signals/computed)
