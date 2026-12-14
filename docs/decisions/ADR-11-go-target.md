# ADR-11: Go target, runtime selection and support code

- Status: Proposed (deferred to Phase 3)
- PRD: §23.2 item 11, D-06, D-05

## Context

Phase 3 adds optional Go compute with a pinned toolchain and matching browser runtime.

## Decision

None yet. There is no `go.work`, Go module or Go toolchain in the repository, and Phase 1 and 2 quality checks must not invoke Go (DOC-05).

## Alternatives considered

To be recorded in Phase 3: standard Go WASM with `wasm_exec.js` versus TinyGo; server process ownership models.

## Consequences

Phase 1 apps and tools must build on a machine without Go.

## Evidence

None yet. `bun run analyze` rejects `wasm_exec.js` and Go compute packages in Phase 1 outputs.
