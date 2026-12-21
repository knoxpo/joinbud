# Transactions

A **transaction** makes a group of writes all-or-nothing: if its callback throws, every Delta write it made is undone and nobody is notified of any of them.

Imported from `@joinbud/delta/transaction`. [`transaction`](/docs/api/delta/transaction/transaction) is **experimental**: shipped and supported, but its contract may still change in a minor release. The example is [Transactions](/docs/examples/delta-transactions).

## Why transactions

A [`batch`](signals.md#writes-and-batches) delays notifications but keeps every write made before a throw. When writes depend on each other, such as moving stock and recording an order, a failure halfway leaves the state inconsistent. A transaction undoes the half that happened.

## How it works

- Writes apply as they happen, so reads inside the callback, of signals, computed values and collection aggregates, see them.
- If the callback returns, the writes are committed and subscribers and effects run once, as after a batch.
- If the callback throws, the writes to signals, stores, atoms and collections are undone in reverse order before anything is notified, and the error is rethrown.
- A callback that returns a promise is rejected and rolled back: a transaction is synchronous.

::example delta-transactions#transaction

## Limits

- Transactions do not nest.
- Only Delta state is restored. Network requests, timers, promises and values that escaped the callback are not.
- After a rollback, values and collection order are restored, but revision counters and snapshot identities still advance.
- An effect whose inputs were touched can run once more after a rollback, with the restored values.

## Call sequence

A transaction that commits, and one that throws:

```mermaid
sequenceDiagram
  participant App
  participant Tx as transaction
  participant G as Delta state
  participant Sub as subscribers and effects
  App->>Tx: transaction(callback)
  Tx->>G: start recording an undo step per write
  App->>G: stock.patch, orders.insert
  G-->>Tx: undo steps
  alt callback returns
    Tx->>Sub: commit, notify once
  else callback throws
    Tx->>G: run the undo steps, newest first
    Note over Sub: nobody is notified
    Tx-->>App: rethrow the error
  end
```

## States

```mermaid
stateDiagram-v2
  [*] --> Running: transaction(callback)
  Running --> Committed: callback returns
  Running --> RolledBack: callback throws or returns a promise
  Committed --> [*]: subscribers and effects run once
  RolledBack --> [*]: writes undone, error rethrown
```

## When to use a transaction

- **Use `transaction`** when a failure part-way must leave no trace: an order that reserves stock, a transfer between two accounts.
- **Use `batch`** when you only want one notification for several writes. It is cheaper: 10 committed patches took 1.818 µs in a batch and 2.829 µs in a transaction in Bun ([Performance](performance.md#collections)).
