# Selecting state

`store.select(read, equal?)` derives a read-only signal from a store's state that notifies its readers only when its own result changes. Selections are how components and effects subscribe to the part of a store they use, instead of to the whole snapshot.

## When to use a selection

- A component shows one part of a store, such as the item count of a cart, and should not re-render when other parts change.
- You compute a value from the state, such as a subtotal, and want it cached until the state changes.
- An effect or a [resource](resource.md) should react only to a slice of the state.

Reading `state()` directly is fine in code that runs once, such as an action. In anything that re-runs on change, prefer a selection.

## Selecting and comparing

`select` takes a function of the snapshot. Its result is compared with the previous result using `Object.is`, unless you pass an `equal` function as the second argument:

::example state-select#select

`skus` builds a new array on every run, so `Object.is` would always see a change. The `equal` function compares the contents, so readers are notified only when the list of SKUs really differs. When a selection returns a primitive, such as a number or a boolean, you don't need `equal`.

A selection is a [computed signal](../signals/computed.md), so you can combine it with other signals, as `label` does. The signals package also has a standalone [`select`](../signals/selecting.md) for slicing any signal; `store.select` is the same idea bound to the store's state.

## Reading selections

In React, read a selection with `useSignalValue`. Without React, call it, or subscribe to it:

::tabs React=state-select#view-react | Without React=state-select#view-plain

`subscribe` calls its listener on each change after the current value, and returns a function that stops it. Pass `{ emitInitial: true }` to also receive the current value at once.

## How it relates to the other pieces

- Selections are the store's [derived values](store.md#state-derived-values-and-actions).
- A [resource](resource.md) that reads a selection in its `params` reloads only when that selection changes, not on every store update.
- [Stores as services](store-services.md) usually expose selections, not the store itself, so components cannot patch it directly.

## Pitfalls

- **Creating selections during render.** Each `select` call creates a new signal, so a component that calls it in render subscribes to a new signal every time. Create selections once, next to the store.
- **Returning new objects without `equal`.** `state => ({ a: state.a })` is a new object every time, so every update notifies. Return primitives, select each field separately, or pass `equal`.
- **Side effects in the read function.** It can run at any time and must not change anything. Use an [effect](../signals/effects.md) for side effects.

## API reference

- [`Store`](/docs/api/store/Store), [`store`](/docs/api/store/store)
- [`computed`](/docs/api/signals/computed), [`select`](/docs/api/signals/select), [`SubscribeOptions`](/docs/api/signals/SubscribeOptions)
- [`useSignalValue`](/docs/api/react/useSignalValue)
