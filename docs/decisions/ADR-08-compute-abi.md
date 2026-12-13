# ADR-08: Compute ABI, schema, async/sync APIs, transfer and cancellation

- Status: Proposed (deferred to Phase 2)
- PRD: §23.2 item 8, D-06, D-05

## Context

Phase 2 adds Rust compute. It needs a versioned contract for numeric ranges, bigint, errors, buffer transfer and cancellation.

## Decision

None yet. Phase 1 contains no compute code by rule (D-05). The roadmap row "08 · Compute ABI" records the decision as due at iteration 2.0–2.3.

## Alternatives considered

To be recorded when Phase 2 starts: wasm-bindgen generated glue versus a first-party IR and codec generator; copy versus transfer versus borrow for buffers; cooperative versus interrupting cancellation.

## Consequences

Phase 1 must stay free of compute and WASM paths so this decision is not constrained early.

## Evidence

None yet for the ABI. The absence of compute code in Phase 1 is checked by `bun run analyze` (`scripts/analyze.ts`) and `tests/phase-dependencies.test.ts`.
