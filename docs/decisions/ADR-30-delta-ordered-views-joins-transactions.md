# ADR-30: Delta ordered views, joins and transactions

- Status: Accepted for ordered views, extremes, distinct, joins and float sums (built and tested in M4). Experimental for `transaction` (built, one known limit).
- Scope: `packages/delta/src/collections/{ordered,join}.ts`, `packages/delta/src/transaction.ts`
- Source: Delta PRD §6.3 COL-07/09–12, §6.4, §6.5, §7.1, TX-03–09, D-13
- Ledger: [delta-ledger](../specification/delta-ledger.md)

## Ordered views

- `sortBy(compare)` keeps the rows of its upstream in `compare` order. Ties are broken by key (numbers before strings, then natural order), so the order is total and deterministic. `snapshot()` follows it.
- Representation: an array of keys, binary search for the position, `Array.splice` to move. A splice shifts O(n) keys, so this is O(log n) comparisons plus an O(n) memory move, not the O(log n) of COL-09. Measured cost is in the ledger; a balanced tree replaces it if sorted views much larger than 100,000 rows appear. Marked `ponytail:` in `ordered.ts`.
- A comparator that is not a consistent total order is detected when a row is not where its old value says it should be. The view fails like any operator with a throwing selector and recomputes on the next change.
- `limit(count, offset)` is a window over a sorted view. It rebuilds the window after every upstream change, O(count), and emits only what differs; rows crossing either boundary appear as insert and remove. Reading `limit` on an unsorted view throws.

## Extremes and distinct

- `min(selector)` and `max(selector)` hold the extreme value and how many rows have it. Only the removal of the last row holding the extreme rescans every row. `sortBy(...).limit(1)` is the alternative without that case. `null` when empty.
- `distinct(selector)` is `groupBy(selector).count()`: one row per value with its row count; a value leaves when its count reaches zero. Values are keys (string or finite number).

## Joins

- `join` and `leftJoin` are equijoins of two collections on a selected value from each side. Both sides are indexed by that value.
- One output row per matching pair, so repeated values multiply. The row key is `joinKey(leftKey, rightKey)`, a JSON array; a row key is never the join value.
- `leftJoin` adds one row with `right: undefined`, keyed `joinKey(leftKey)`, for a left row without a match. It is removed when the first match arrives and restored when the last one leaves.
- Cost per change is proportional to the number of matching rows on the other side. No full outer join, no non-equality join, no more than two inputs per operator (chain them).

## Float sums

`sumFloat` adds and subtracts in floating point and recomputes from every row each 65,536 changes, which bounds accumulated rounding. It is close to a fresh `reduce`, never bit-identical, and a non-finite contribution makes the total non-finite until it leaves and the next rebase or change settles it. Exact sums remain the default (ADR-27).

## Transactions

`transaction(change)` from `@joinbud/delta/transaction`.

Decision: an undo journal, not a staging overlay. Writes are applied as they happen inside a batch and each records how to reverse itself; a throw replays the journal backwards before the batch ends.

- Read-your-writes, including every derived value and aggregate, comes for free: the writes are real.
- No subscriber sees a staged value: the batch holds notifications, and effects run from the scope scheduler, never inside the synchronous call.
- After a rollback, `subscribe` and `subscribeDelta` listeners are told nothing: values return to what they were, collection rows are the same objects in the same order, and derived rows equal by value are not reported.
- A thenable result is a failure: rolled back, then a `TypeError`.
- Nesting throws. A `batch` inside or around a transaction is allowed; a failed transaction inside a batch undoes only its own writes.
- A derived error (a selector that throws) does not reject the transaction: the write commits and the operator is in its recoverable failed state (ADR-28). Validation errors such as a duplicate key do reject it.
- Only Delta state is restored. I/O, promises and values that escaped are not.

Cost on the kernel: none on a plain write. `write` already tests one counter to reject writes from a computed; a transaction adds a constant to that counter, so the same test routes to the journal.

Known limit, the reason it stays experimental: an effect or watch whose inputs were written or read inside a rolled-back transaction may run once more with the restored values. It never sees a staged value. The kernel decides re-runs by version, and a value that went away and came back has a new version. Fixing it means comparing values per dependency in effects.

Not restored by a rollback: revision counters and the identity of `snapshot()` arrays, which still advance; and the entry order of a filtered or mapped view, which is by entry (ADR-28).

Order capture: restoring a removed row appends it, so before the first `remove`, `clear` or `replaceAll` on a collection in a transaction its key order is copied once, O(rows). A transaction of inserts and patches never pays that (2.7 µs for ten patches against 1.8 µs for a batch, at 100,000 rows). An earlier version copied the order on every transaction and cost 443 µs.

Request safety: the journal is a module variable that exists only during the synchronous call, so it cannot span an `await` or leak between requests (TX-09).
