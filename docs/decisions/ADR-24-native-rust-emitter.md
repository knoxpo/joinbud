# ADR-24: Rust emitter for JoinBud Native (Phase B)

- Status: Proposed (B0 measured; the emitter is not built)
- Scope: JoinBud Native: the GPUI host, the Node.js worker and `compute-server`.
- Related: [ADR-08](ADR-08-compute-abi.md), [ADR-09](ADR-09-native-linking.md), [ADR-22](ADR-22-runtime-size-and-performance-budgets.md), [ADR-23](ADR-23-aot-and-jit-modes.md#native-direction)

## Context

ADR-23 left one native question open: should the compiler emit Rust for proven pure units, such as the route matcher, form validators and pure `computed` functions, so that a native app runs them outside the JavaScript worker? Today a native app is three processes: the GPUI host draws, the worker runs all application JavaScript, and `compute-server` runs hand-written Rust compute crates. They talk in JSON lines over standard input and output.

Rust code can run in two places, and each has its own cost:

- **`compute-server`**, through the compute ABI. Measured in iteration 2.7 (`docs/status.md`): a tiny call costs 0.05 µs in TypeScript and 11 µs in a native process. Rust wins only on heavy work: 38 times faster on two million rounds of 64-bit mixing, 3.6 times on a million floats in and out.
- **The host**, which would answer an event without asking the worker. That saves at most the host-to-worker round trip.

What the candidate units cost in the worker today (ADR-23 evidence, `benchmarks/aot-share.ts`): route recognition and links about 9 µs on 300 routes, building an injector about 2 µs, reading form shapes about 15 µs for 1,000 rows.

## B0: the round trip

`node benchmarks/native-roundtrip.mjs` bundles the worker with the B-DESKTOP app (a counter button above 1,000 rows), clicks the button over the worker's standard input 300 times, and times each click until its commit line arrives. Measured on an M5 Max, Node 24.17.0, production React, the first 50 clicks dropped:

|  Rows | Click to commit, median |      p95 |   Commit size |
| ----: | ----------------------: | -------: | ------------: |
|    10 |                0.044 ms | 0.073 ms |   1,748 bytes |
| 1,000 |                0.638 ms | 0.950 ms | 151,086 bytes |

The whole round trip, React's render included, is under 1 ms at 1,000 rows, or about 4% of a 60 Hz frame. Host layout and paint are not in this figure.

## Decision

1. **No automatic Rust emission for framework units.** Every candidate costs single-digit microseconds in the worker. Moving one into `compute-server` adds about 11 µs per call, and moving it into the host saves at most the 0.6 ms round trip above, of which the unit itself is a few microseconds. Neither is measurable in a frame, and both would add a second implementation that the ADR-23 parity rule would then have to hold across languages.
2. **Heavy pure work stays opt-in Rust.** Where Rust pays off (bulk numeric work, hashing, parsing), the app already writes a compute crate and gets generated TypeScript bindings ([Rust in native apps](../../apps/docs/content/docs/native/rust-modules.md)). A TypeScript-to-Rust emitter for user code is deferred until an application shows a hot pure function it cannot reasonably write in Rust.
3. **The worker's JavaScript stays the only implementation** of routing, DI, forms and components in a native app. AOT output from ADR-23 (the route table, the compiled components) reaches the worker unchanged, because it is JavaScript.

## Finding outside this record

B0 shows that each commit carries the whole element tree: 151 KB of JSON per click at 1,000 rows, against 1.7 KB at 10 rows, and the round trip grows with it. Sending only the changed nodes would shrink both the message and the host's parse. That is a protocol change (`protocol: 2` in [the host protocol](../../apps/docs/content/docs/native/protocol.md)), not a compiler one, and needs its own measurement with the host's parse and layout included.

## Alternatives considered

- **Emit Rust for the route matcher, validators and pure `computed` functions** (the ADR-23 sketch). Rejected on the numbers above.
- **Run the whole React tree in Rust.** Out of scope, as in ADR-23.
- **Host-side handlers for simple events,** such as toggling a class on hover without the worker. Deferred: the round trip it would save is under 1 ms, and the host would need its own copy of application state.

## Consequences

- Phase B has no build step to schedule. The `aot` option has no native-only area.
- The numbers to revisit are the round trip at the app's real tree size and any pure function that shows up in a worker profile above about 1 ms.

## Evidence

`node benchmarks/native-roundtrip.mjs [rows]` (needs the built renderer), `NODE_ENV=production bun benchmarks/aot-share.ts`, and the B-COMPUTE results archived in `benchmarks/iteration-2.7/compute.json`.
