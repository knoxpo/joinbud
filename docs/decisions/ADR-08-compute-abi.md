# ADR-08: Compute ABI, schema, async/sync APIs, transfer and cancellation

- Status: Proposed (interface description decided in 2.0; codec, buffers and cancellation due in 2.1 to 2.3)
- PRD: §23.2 item 8, D-06, D-05

## Context

Phase 2 adds Rust compute. It needs a versioned contract for numeric ranges, bigint, errors, buffer transfer and cancellation.

## Decision

Decided in iteration 2.0:

- A compute crate marks functions with `#[export]` and boundary types with `#[derive(ComputeType)]` (`compute/joinbud-compute`). The attributes declare eligibility only. They pass the item through unchanged and export nothing.
- The native compiler reads the crate's source with `syn` into a versioned, language-neutral interface (`crates/joinbud-analysis/src/compute.rs`, `COMPUTE_ABI = 1`): module name, exports with a stable id `<module>#<rust path>`, parameters, result, error type, the records they mention, and source documentation. Nothing is compiled to produce it.
- Supported value types follow PRD 16.3: `bool`, `String`, fixed-width integers up to 32 bits, `i64`/`u64` as bigint, `f32`/`f64`, `Vec<u8>` as bytes, `Option<T>`, `Vec<T>` and records with named public fields. `usize`/`isize`, references, generics, methods, async and unsafe functions are rejected with a diagnostic naming the item.
- A call from TypeScript is asynchronous. Until the bridge exists it rejects with `BACKEND_UNAVAILABLE`.

Not decided yet: the wire codec (a first-party codec generated from the interface, or `wasm-bindgen` glue), buffer copy/transfer/borrow rules, and cancellation. Those are due in 2.1 to 2.3 with measurements.

## Alternatives considered

To be recorded when Phase 2 starts: wasm-bindgen generated glue versus a first-party IR and codec generator; copy versus transfer versus borrow for buffers; cooperative versus interrupting cancellation.

## Consequences

Phase 1 must stay free of compute and WASM paths so this decision is not constrained early.

## Evidence

- `cargo test -p joinbud-analysis compute`: eligible exports, types and documentation read from the fixture; unsupported signatures rejected with a reason.
- Phase 1 applications stay free of compute: `bun run analyze`, `tests/phase-dependencies.test.ts`.
