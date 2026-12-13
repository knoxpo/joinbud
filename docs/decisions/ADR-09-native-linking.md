# ADR-09: Consolidated native link target and dependency diagnostics

- Status: Proposed (deferred to Phase 2)
- PRD: §23.2 item 9, D-09

## Context

D-09 sets one consolidated production artifact per compute language and target as the default, independent of source layout.

## Decision

None yet. No compute artifacts exist in Phase 1. The roadmap row "09 · Native linking" lists the proof: inspect final exports and assets and show the zero-live-export case.

## Alternatives considered

To be recorded in Phase 2: one artifact per crate versus one per target/configuration; diagnostics for incompatible dependency graphs versus silent splitting.

## Consequences

None for Phase 1 beyond keeping compute crates out of the Cargo workspace.

## Evidence

None yet. `bun run analyze` rejects compute crates (`wasm-*`, `joinbud-*-compute`) in the default Cargo tree.
