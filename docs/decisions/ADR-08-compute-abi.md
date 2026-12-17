# ADR-08: Compute ABI, schema, async/sync APIs, transfer and cancellation

- Status: Accepted. Borrowed buffers, stateful handles and shared memory are not offered.
- PRD: §23.2 item 8, D-06, D-05

## Context

Phase 2 adds Rust compute. It needs a versioned contract for numeric ranges, bigint, errors, buffer transfer and cancellation.

## Decision

Decided in iteration 2.0:

- A compute crate marks functions with `#[export]` and boundary types with `#[derive(ComputeType)]` (`compute/joinbud-compute`). The attributes declare eligibility only. They pass the item through unchanged and export nothing.
- The native compiler reads the crate's source with `syn` into a versioned, language-neutral interface (`crates/joinbud-analysis/src/compute.rs`, `COMPUTE_ABI = 1`): module name, exports with a stable id `<module>#<rust path>`, parameters, result, error type, the records they mention, and source documentation. Nothing is compiled to produce it.
- Supported value types follow PRD 16.3: `bool`, `String`, fixed-width integers up to 32 bits, `i64`/`u64` as bigint, `f32`/`f64`, `Vec<u8>` as bytes, `Option<T>`, `Vec<T>` and records with named public fields. `usize`/`isize`, references, generics, methods, async and unsafe functions are rejected with a diagnostic naming the item.
- A call from TypeScript is asynchronous. Without a module to run, it rejects with `BACKEND_UNAVAILABLE`.

Decided in iteration 2.1:

- **A first-party codec, no `wasm-bindgen`.** Values cross as bytes in a fixed layout: little-endian, declaration order, no names. `bool` is one byte; integers and floats are their fixed width; `String`, bytes and `Vec<T>` are a `u32` count followed by the content; `Option<T>` is a tag byte and then the value; a record is its fields in order. 64-bit integers, NaN and negative zero cross exactly. Rust implements it in `joinbud-compute` (`Wire`, with `#[derive(ComputeType)]` for records); TypeScript implements it in `@joinbud/compute`, driven by a signature the generated binding carries.
- **Calling convention.** The entry exports `jb_alloc` and `jb_free` and one wrapper per live binding, taking a pointer and a length and returning the reply as pointer and length packed in a `u64`. The reply's first byte is its status: value, the function's error, unreadable arguments, or an export the module does not have (reported as `BACKEND_UNAVAILABLE`). The compiled module has no imports.
- **Validation happens in TypeScript before the call.** Integers are range-checked, 64-bit values must be bigints, and a failure names the argument path. The Rust side checks again, since JavaScript callers can bypass the types.
- **Errors.** Rejections are `ComputeError` with a stable `code`: `INPUT_INVALID`, `DOMAIN_ERROR` (a Rust `Err`, whose string becomes the message), `MODULE_TRAP` (a panic; the instance is discarded and the next call starts a fresh one), `TRANSPORT_ERROR`, `BACKEND_UNAVAILABLE`, `CANCELLED` and, from 2.3, `TIMEOUT`.
- **Instantiation.** Nothing is loaded until the first call; concurrent first calls share one instantiation; a failed load is not cached.
- **Cancellation** in 2.1 only suppressed delivery; 2.3 below adds interruption. Messages are capped at 16 MiB on both sides.
- **Declarations** are generated from the interface, documented from the Rust source, and written to `.joinbud/compute/<module>.d.ts`.

Why not `wasm-bindgen`: it turns Rust structs into JavaScript classes with their own lifetime, where the contract here is plain records with exact integers and stable error codes (PRD 16.2). The codec is about 250 lines on each side and needs no build tool beyond `cargo`.

Decided in iteration 2.3, background execution:

- **One shared worker, one call at a time.** `{ background: true }` runs a call in a module worker. The calling thread compiles the module once and posts it; the worker makes its own instance. The queue lives on the calling thread and holds at most 256 waiting calls; past that a call is refused with `BACKEND_UNAVAILABLE`.
- **Three cancellation levels.** A call cancelled while queued is never sent. A running background call is interrupted by terminating the worker, which is safe because nothing else is running in it; the next call starts a fresh worker and instance. A call running on the calling thread cannot be interrupted, so only its result is dropped. For that reason a call with a `signal` or `timeoutMs` that does not set `background` goes to the worker; `background: false` keeps it on the calling thread. If the worker cannot be started, such a call falls back to the calling thread.
- **Synchronous form.** `callSync` (the `<name>Sync` bindings) encodes, calls and decodes without a promise on an instance `loadCompute` (`ready()`) made earlier. It takes no options. A plain promise call on a loaded module takes the same path.
- **`timeoutMs`** applies to background calls and to the process transport, stops the call the same way and rejects with `TIMEOUT`.
- **Buffers are copied.** Arguments are encoded into the runtime's own buffer, which is what gets transferred to the worker, so nothing the caller holds is detached. There is no borrowed view into module memory and no transfer of caller buffers.
- **No stateful handles.** Every value crosses by copy, so there is nothing generation-bound to dispose. A trap discards the instance; the compiled module is kept and re-instantiated.
- Validation, encoding and decoding stay on the calling thread; the worker only moves bytes.

Decided after 2.7:

- **Enums.** An enum that derives `ComputeType` crosses as its variant's index in one byte followed by that variant's fields. Variants are unit or have named fields. TypeScript sees a union discriminated by `kind`, whose value is the Rust variant name. The interface lists an enum among `types` with `variants` instead of `fields`; the ABI version is unchanged because existing layouts did not move.
- **Numeric lists.** A list of numbers given as the matching typed array is copied whole on a little-endian host, and a plain array of doubles is written into one reserved block. Results stay plain arrays.
- **ABI 2: the argument buffer stays the host's.** A wrapper reads its arguments and no longer releases them; the host calls `jb_free` after the call. That lets the host ask for seven bytes more than the message and start it where the first large block of numbers falls on an 8-byte boundary. A plain array of doubles is then written by the engine straight into the module's memory, and a parameter declared `&[T]` of numbers (the interface marks it `borrowed`; on the wire it is a list) is read in place, with a copy only when the bytes are not aligned, as in the native process. `Vec<T>` parameters still copy, because a `Vec` owns its memory. Measured cause and effect are in `benchmarks/README.md`.
- **`isComputeError`** recognises a failure by shape as well as class. In development an error carries the generation it ran on.
- **The native-process queue** is bounded at 256 waiting calls, like the worker's.

Decided later in Phase 2:

- **`Buffer<T>`.** `joinbud_compute::Buffer<T>`, for a number wider than a byte, is a `Vec` in Rust with the same bytes on the wire as a list. TypeScript sees the matching typed array in both directions (`Buffer<f64>` is a `Float64Array`), copied whole each way, so neither side keeps a view of the other's memory. A plain array is refused for a `Buffer` parameter. `Buffer<u8>` is bytes. The interface has a `buffer` kind and the signature a `['buffer', '<number type>']` shape. `Vec` results stay plain arrays, and `Vec` numeric parameters still accept the typed array.
- **Positional variant fields.** An enum variant may have positional fields. They are named by index in TypeScript, `0`, `1` and so on: `Figure::Rect(2.0, 3.0)` is `{ kind: 'Rect', 0: 2, 1: 3 }`. The layout is the same as for named fields. This supersedes "Variants are unit or have named fields" above.
- **Length limits.** `#[compute(max = N)]` on a `String`, `Vec` or `Buffer` parameter or field sets the longest accepted length: UTF-8 bytes of a string, items otherwise. The signature wraps the shape as `['max', N, shape]`. TypeScript checks it before the call and rejects with `INPUT_INVALID` and a message such as `argument 1: longer than 4`. Rust checks again when decoding (`joinbud_compute::limit`), in the generated wrapper for a parameter and in the derived `Wire` implementation for a field. On any other type the attribute is refused with a diagnostic. The 16 MiB message cap still applies.
- **No recursive types.** A compute type that contains itself, directly or through other types, is refused at discovery. A value's layout is its fields written out in full, so such a type has none; refusing it also bounds how deeply a value can nest.
- **Transfer.** `encodeComputeValue` and `decodeComputeValue` carry the typed arrays a `Buffer` becomes, tagged by element type, as base64 of their little-endian bytes. A payload whose length is not a whole number of elements is refused.
- **Streaming compilation.** When the module source is a `Response` served as `application/wasm` and the host has `WebAssembly.compileStreaming`, the runtime compiles while the bytes arrive. Otherwise it reads the bytes and compiles them.
- The ABI version is unchanged: existing layouts did not move.

## Alternatives considered

- `wasm-bindgen` generated glue: rejected, see "Why not `wasm-bindgen`" above.
- Transferring or borrowing caller buffers: not offered. Copying keeps the caller's buffers usable and leaves nothing to dispose. The measured cost is in `benchmarks/compute.ts` (a 10,000-number list costs about 80 µs to marshal).
- Cooperative cancellation inside Rust: needs every function to poll a flag. Terminating the worker interrupts any function and is safe because the worker runs one call at a time.

## Consequences

Small calls are slower than the same work in TypeScript because marshalling dominates; compute pays off for CPU-bound work. Applications that do not use compute stay free of compute and WASM paths (A-40).

## Evidence

- `cargo test -p joinbud-analysis compute`: interface, wrappers and declarations, including that every declaration is documented and that generation is deterministic.
- `bun run test:compute`: the codec round-trips every kind and rejects malformed bytes without over-allocating.
- `bun test tests/compute-contract.test.ts`: TypeScript calls the compiled fixture through the generated bindings. Every supported kind round-trips, including the 64-bit extremes, NaN and negative zero; nine kinds of invalid input are refused with the field named; a Rust `Err` is `DOMAIN_ERROR`; a panic is `MODULE_TRAP` and the next call works; three concurrent first calls instantiate once; a failed load is retried. The generated declarations typecheck a consumer and reject wrong argument types.
- The same contract test covers `Buffer<f64>` in both directions and a plain array refused, positional variant fields, and length limits refused in TypeScript and, for a caller that skips the generated check, in Rust. `cargo test -p joinbud-analysis compute` covers the refused recursive type and a `max` on a type that has no length. `tests/compute-resource.test.ts` covers typed arrays in the transfer codec.
- Phase 1 applications stay free of compute: `bun run analyze`, `tests/phase-dependencies.test.ts`.
- `bun test tests/compute-worker.test.ts`: a 470 ms call blocks the calling thread for its duration but stalls it for under 10 ms in the worker; queued calls complete in order on one compiled module; a call cancelled while queued never runs; a running background call and a timed-out one are stopped early and the next call works; a panic in the worker is `MODULE_TRAP` and the worker is replaced; 300 simultaneous calls are bounded at 256 waiting.

## Resources, transfer and the process transport (iterations 2.4 and 2.5)

- **`computeResource`** (`@joinbud/compute/resource`) is a resource whose loader is a compute call. It adds nothing to the ABI: parameters come from signals, a superseded run is aborted through the call's signal.
- **Result transfer.** A server result reaches the browser as JSON. JSON cannot carry a `bigint`, bytes, `NaN`, infinities or negative zero, so `encodeComputeValue` tags those values and `decodeComputeValue` restores them. The tag is one reserved key, `$joinbud`. A record field cannot have that name, because field names come from Rust identifiers, so the encoding is unambiguous. The decoder treats its input as untrusted: only plain data, known tags and bounded nesting are accepted.
- **Process transport** (`@joinbud/compute/process`). The same request bytes, framed with a length, are written to a native executable's standard input; replies come back framed on standard output with the same status byte. Each reply frame starts with the bytes `JBR1`, so anything else a function prints to standard output is detected: the process is stopped and the call is told why. One call is outstanding at a time, so a reply always belongs to the call that is waiting. A process that exits rejects that call with `MODULE_TRAP` and is restarted on the next call, within a restart limit. Output from a process that was stopped is never read.
- **A call that never runs is cheaper to check than a call that runs.** Arguments are validated while they are encoded. Error paths ("argument 1.items[3]") are computed only after an encode fails, by encoding again; computing them for every element made a 10,000-element array 2.5 times slower.

Evidence: `tests/compute-resource.test.ts`, `tests/compute-process.test.ts`, `benchmarks/compute.ts`.
