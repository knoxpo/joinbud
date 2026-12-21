# ADR-27: Delta numeric domain for incremental aggregates

- Status: Proposed (decided for M3; nothing implemented yet)
- Scope: `packages/delta/src/collections` (M3)
- Source: Delta PRD §6.4, COL-05/06, TX-05

## Decision

- `sum` over `number` accepts finite safe integers only. A contribution or a total outside `Number.isSafeInteger` is an overflow. No wrapping, no silent float.
- `bigint` aggregates use a separately typed constructor. The domain is never inferred from the first row, and `number` and `bigint` are never mixed.
- Empty aggregates: `sum` 0, `count` 0, `average`/`min`/`max` `null`.
- Overflow does not reject the source mutation, which is already applied when an operator sees it. The aggregate becomes an error-valued node (PRD §7.1 initial policy) and is rebuilt by a full scan on its next change. `insert` and `patch` never throw for a derived overflow.
- Float mode is M4, opt-in, with a declared tolerance, and is never described as bit-identical to a JavaScript `reduce`.

## Open

Whether `average` exposes numerator and count or a rounded value is decided with its M3 conformance examples.
