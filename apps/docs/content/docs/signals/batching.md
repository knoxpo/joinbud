# Batching

`batch(fn)` runs several writes as one change, so subscribers and components are notified once, with the settled values, instead of after each write. Writes inside the batch still apply immediately; only the notifications wait.

## When to use a batch

Use `batch` when you write two or more signals that belong together, and something observes them synchronously:

- `subscribe` listeners, which run right after each write;
- React components reading signals through `useSignalValue` or `useRenderValue`, which are built on subscriptions;
- `toObservable` streams, which emit each settled value.

[Effects and watches](effects.md) already wait for a microtask, so synchronous writes reach them together without a batch. A batch does no harm there, and it keeps the code correct if an observer is added later.

## Group related writes

Without a batch, a subscriber runs after each write, and can see a state that never really existed, such as a new street in the old city:

::example signals-batching#batch

The listener runs once, after the batch, with the final address.

```mermaid
sequenceDiagram
  participant You
  participant S as street and city
  participant L as subscriber
  You->>S: batch starts
  You->>S: street.set
  You->>S: city.set
  Note over L: waiting
  You->>S: batch ends
  S->>L: one call with the final label
```

## Reads inside a batch

A batch only delays notifications. Writes apply straight away, and reads inside the batch, including reads of computed values, see the new values. `batch` returns what its callback returns:

::example signals-batching#reads

## Nested batches

Batches nest. Notifications wait for the outermost batch to end, so functions that batch their own writes can be combined freely:

::example signals-batching#nested

At the end of the batch, each observer checks whether its value really changed. If the writes end where they started, observers are not called at all.

## Errors

If the callback throws, the batch ends anyway. Writes made before the error are kept, not rolled back. Observers are notified of them, and then the error is thrown from `batch`. If observers also throw, all the errors are thrown together as an `AggregateError`.

The callback must be synchronous. Passing an async function throws a `TypeError`, after the code before its first `await` has already run.

## How it relates to the other kinds

- Batching changes when observers run, not what values they see. [Computed values](computed.md) are consistent with their inputs inside and outside a batch.
- A write made outside any batch is a batch of one: its subscribers run as soon as it finishes.
- Event handlers and service methods that change several signals are good places for a batch.

## Pitfalls

- **Expecting a rollback.** A batch is not a transaction. Validate before you write, or restore the old values yourself.
- **Awaiting inside a batch.** Writes after an `await` happen after the batch has ended. Batch each synchronous group of writes separately.

## API reference

- [`batch`](/docs/api/signals/batch)
