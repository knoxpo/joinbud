# Linked signals

A linked signal is a writable value that recalculates from a source whenever that source changes, and keeps your manual writes until then. Use it for a choice that has a sensible default but can be overridden: a page number, a selected option, a draft copy of loaded data.

## When to use a linked signal

Reach for `linkedSignal` when a value needs both of these:

- it is derived from other state, so it must follow that state when it changes, and
- the user or your code can change it directly in the meantime.

A [computed value](computed.md) has the first property but cannot be written. A [writable signal](writable.md) has the second but never resets. Without `linkedSignal`, you would combine a writable signal with an effect that writes to it when the source changes, and the two would be out of step until the effect runs.

## Reset when the source changes

`linkedSignal({ source, computation })` takes a `source` function, which reads the signals that decide when to reset, and a `computation`, which chooses the value after a reset. Here, a new search always starts at page 1:

::example signals-linked#reset

`set` and `update` work as on any writable signal. A manual value stays until the source produces a different value.

## Keep a choice that is still valid

The `computation` receives the new source value and `previous`, which holds the last source value and the linked value just before the change, including any manual write. On the first run, `previous` is `undefined`. Use it to keep the user's choice when it still makes sense:

::example signals-linked#previous

How it behaves, step by step:

```mermaid
sequenceDiagram
  participant User
  participant S as shipping
  participant O as options
  User->>S: set express
  Note over S: manual value, kept
  User->>O: set a list with express
  User->>S: read
  S->>O: did the source change?
  O-->>S: yes
  S->>S: computation keeps express
  User->>O: set a list without express
  User->>S: read
  S->>O: did the source change?
  O-->>S: yes
  S->>S: computation picks the first option
```

Like a computed value, a linked signal is lazy: the computation runs when you next read it, not at the moment the source changes.

## Choose what the source returns

The source is compared with `Object.is` to decide whether to reset. Return exactly the values that should cause a reset, and prefer primitives:

::example signals-linked#source

Here, changing the sort order leaves the page alone, and a new query resets it. If the source returned a new object, such as `{ query: filters().query }`, every change to `filters` would produce a new reference and reset the page.

Only the `source` is tracked. Signals read inside `computation` are not dependencies, so they can inform the new value without causing resets.

## Equality

Pass `equal` in the options to compare values of the linked signal itself. It applies to both manual writes and resets, as it does for a [writable signal](writable.md#equality).

## How it relates to the other kinds

- It is a computed value with a `set` method. Reading it in a computed value, an effect or a component tracks it like any other signal.
- Manual writes never flow back into the source. To change the source, write to the source.
- Linked signals are a good fit for drafts: the source is the loaded record, and the linked value is the copy the user edits until a different record loads.

## Pitfalls

- **A source that builds objects or arrays.** It resets on every change to anything it reads. Return a primitive, or a value that is already stored in a signal.
- **Expecting a reset when the computation's inputs change.** Only the source is tracked. Move the signal into the source if a change to it should reset the value.
- **Side effects in the computation.** Like any calculation, it must be synchronous and must not write signals.

## API reference

- [`linkedSignal`](/docs/api/signals/linkedSignal)
- [`LinkedSignalOptions`](/docs/api/signals/LinkedSignalOptions), [`LinkedPrevious`](/docs/api/signals/LinkedPrevious)
