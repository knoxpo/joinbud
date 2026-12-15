# ADR-09: Consolidated native link target and dependency diagnostics

- Status: Proposed (entry generation and manifest shape decided in 2.0; production linking due in 2.2)
- PRD: §23.2 item 9, D-09

## Context

D-09 sets one consolidated production artifact per compute language and target as the default, independent of source layout.

## Decision

Decided in iteration 2.0:

- Consolidation is done by a generated link root, not by merging sources or binaries. `compute::entry` writes one Rust entry point per application that exports a wrapper for each live binding and nothing else. Each wrapper is exported under its binding id, so an artifact's export list can be compared with the manifest directly.
- The compute crate itself is an ordinary library. Whatever its exports call, including private helpers, is kept by the Rust linker; whatever nothing retained calls is dropped by it.
- The build records the live set in `joinbud/compute-manifest.json`: ABI version, Vite environment, build generation, target (`wasm32-unknown-unknown`), a SHA-256 of each module's interface, and each live export with the reason it was retained. Client and server environments each get their own manifest.
- An empty live set emits nothing: no manifest, no binding runtime, no artifact.
- Compute crates live in `compute/`, a workspace of its own with its own toolchain file. The root workspace, the CLI and the compiler do not depend on it and need no WASM target.

Not decided yet: the production link step (profile, optimizer, cache keys, toolchain hashes in the manifest) and the bounded relink loop when the final live set shrinks. Those are iteration 2.2. The 2.0 manifest carries no toolchain hash.

## Alternatives considered

To be recorded in Phase 2: one artifact per crate versus one per target/configuration; diagnostics for incompatible dependency graphs versus silent splitting.

## Consequences

None for Phase 1 beyond keeping compute crates out of the Cargo workspace.

## Evidence

- `bun test tests/compute-liveness.test.ts`, "the linked artifact exports the live set and nothing else": the generated entry for one live binding is compiled for `wasm32-unknown-unknown`, and the module's function exports are exactly that binding. The 20 KiB artifact has no imports.
- `bun run analyze` rejects compute crates (`wasm-*`, `joinbud-compute`, `joinbud-*-compute`) in the default Cargo tree.
