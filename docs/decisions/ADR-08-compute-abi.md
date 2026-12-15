# ADR-08: Compute ABI, schema, async/sync APIs, transfer and cancellation

- Status: Proposed (interface and codec decided in 2.0 and 2.1; buffer transfer and interruption due in 2.3)
- PRD: §23.2 item 8, D-06, D-05

## Context

Phase 2 adds Rust compute. It needs a versioned contract for numeric ranges, bigint, errors, buffer transfer and cancellation.

## Decision

Decided in iteration 2.0:

- A compute crate marks functions with `#[export]` and boundary types with `#[derive(ComputeType)]` (`compute/joinbud-compute`). The attributes declare eligibility only. They pass the item through unchanged and export nothing.
- The native compiler reads the crate's source with `syn` into a versioned, language-neutral interface (`crates/joinbud-analysis/src/compute.rs`, `COMPUTE_ABI = 1`): module name, exports with a stable id `<module>#<rust path>`, parameters, result, error type, the records they mention, and source documentation. Nothing is compiled to produce it.
- Supported value types follow PRD 16.3: `bool`, `String`, fixed-width integers up to 32 bits, `i64`/`u64` as bigint, `f32`/`f64`, `Vec<u8>` as bytes, `Option<T>`, `Vec<T>` and records with named public fields. `usize`/`isize`, references, generics, methods, async and unsafe functions are rejected with a diagnostic naming the item.
- A call from TypeScript is asynchronous. Until the bridge exists it rejects with `BACKEND_UNAVAILABLE`.

Decided in iteration 2.1:

- **A first-party codec, no `wasm-bindgen`.** Values cross as bytes in a fixed layout: little-endian, declaration order, no names. `bool` is one byte; integers and floats are their fixed width; `String`, bytes and `Vec<T>` are a `u32` count followed by the content; `Option<T>` is a tag byte and then the value; a record is its fields in order. 64-bit integers, NaN and negative zero cross exactly. Rust implements it in `joinbud-compute` (`Wire`, with `#[derive(ComputeType)]` for records); TypeScript implements it in `@joinbud/compute`, driven by a signature the generated binding carries.
- **Calling convention.** The entry exports `jb_alloc` and `jb_free` and one wrapper per live binding, taking a pointer and a length and returning the reply as pointer and length packed in a `u64`. The reply's first byte is its status: value, the function's error, or unreadable arguments. The compiled module has no imports.
- **Validation happens in TypeScript before the call.** Integers are range-checked, 64-bit values must be bigints, and a failure names the argument path. The Rust side checks again, since JavaScript callers can bypass the types.
- **Errors.** Rejections are `ComputeError` with a stable `code`: `INPUT_INVALID`, `DOMAIN_ERROR` (a Rust `Err`, whose string becomes the message), `MODULE_TRAP` (a panic; the instance is discarded and the next call starts a fresh one), `TRANSPORT_ERROR`, `BACKEND_UNAVAILABLE` and `CANCELLED`. `TIMEOUT` is reserved.
- **Instantiation.** Nothing is loaded until the first call; concurrent first calls share one instantiation; a failed load is not cached.
- **Cancellation** so far only suppresses delivery. Messages are capped at 16 MiB on both sides.
- **Declarations** are generated from the interface, documented from the Rust source, and written to `.joinbud/compute/<module>.d.ts`.

Why not `wasm-bindgen`: it turns Rust structs into JavaScript classes with their own lifetime, where the contract here is plain records with exact integers and stable error codes (PRD 16.2). The codec is about 250 lines on each side and needs no build tool beyond `cargo`.

Not decided yet: where an application's module comes from (today the application calls `provideCompute`; the production build wires it in 2.2), buffer transfer and borrowing, and interrupting running work (2.3).

## Alternatives considered

To be recorded when Phase 2 starts: wasm-bindgen generated glue versus a first-party IR and codec generator; copy versus transfer versus borrow for buffers; cooperative versus interrupting cancellation.

## Consequences

Phase 1 must stay free of compute and WASM paths so this decision is not constrained early.

## Evidence

- `cargo test -p joinbud-analysis compute`: interface, wrappers and declarations, including that every declaration is documented and that generation is deterministic.
- `bun run test:compute`: the codec round-trips every kind and rejects malformed bytes without over-allocating.
- `bun test tests/compute-contract.test.ts`: TypeScript calls the compiled fixture through the generated bindings. Every supported kind round-trips, including the 64-bit extremes, NaN and negative zero; nine kinds of invalid input are refused with the field named; a Rust `Err` is `DOMAIN_ERROR`; a panic is `MODULE_TRAP` and the next call works; three concurrent first calls instantiate once; a failed load is retried. The generated declarations typecheck a consumer and reject wrong argument types.
- Phase 1 applications stay free of compute: `bun run analyze`, `tests/phase-dependencies.test.ts`.
