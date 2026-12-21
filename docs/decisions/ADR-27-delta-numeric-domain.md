# ADR-27: Delta numeric domain for incremental aggregates

- Status: Accepted (built in M3: `collections/core.ts` `aggregate`; float mode still M4)
- Scope: `packages/delta/src/collections` (M3)
- Source: Delta PRD §6.4, COL-05/06, TX-05

## Decision

- `sum` over `number` accepts finite safe integers only. A contribution or a total outside `Number.isSafeInteger` is an overflow. No wrapping, no silent float.
- `bigint` aggregates use a separately typed constructor. The domain is never inferred from the first row, and `number` and `bigint` are never mixed.
- Empty aggregates: `sum` 0, `count` 0, `average`/`min`/`max` `null`.
- Overflow does not reject the source mutation, which is already applied when an operator sees it. A total that leaves the safe range is first recomputed exactly in `bigint`, so an intermediate overflow that cancels out is not an error. If it truly does not fit, or a contribution is not a safe integer, the group's `value` is `NaN`; reading a scalar `sum` or `average` in that state throws a `RangeError`. The next change to that group recomputes it.
- `insert` and `patch` do not throw for a derived overflow by themselves. If a `subscribe` listener is watching the failed aggregate, its error surfaces from the write like any failing listener (ADR-28); the row is stored either way.
- `average` is total divided by count as a JavaScript number, `null` when empty.
- Float mode is M4, opt-in, with a declared tolerance, and is never described as bit-identical to a JavaScript `reduce`.

## Evidence

`collections.test.ts` "A-26 A-28" (exact sums, cancelling overflow, fractional contribution, recovery) and the 10,000-operation comparison with a full recomputation.
