# ADR-10: HMR generation publication and declared-state migration

- Status: Accepted
- PRD: §23.2 item 10
- Detail: [CLI and HMR guide](../cli-hmr.md)

## Context

Hot updates must keep the last good build when a rebuild fails, avoid replaying mutations, and only migrate state the application declares.

## Decision

- `joinbudHotDescriptors()` in `packages/vite/src/hmr.ts` (serve-only, `@joinbud/vite/hmr`) stores native descriptor IDs in `import.meta.hot.data.joinbudDescriptors`. The key is source module plus top-level declaration.
- `createHotRegistry` in `packages/devtools/src/index.ts` is created per committed application root and environment. `registry.apply(definition, previous)` returns a handle with the token, a forwarding facade and a mount key.
- A new descriptor ID, contract version or public method shape gets a fresh handle; the old facade is invalidated and the subtree remounts by key.
- State moves only through an explicit snapshot (forms export one during capture); the new generation validates it on construction. Incompatible schemas need a version bump or a migration.
- The previous owner deactivates before the successor activates. A rejected candidate is disposed and the previous owner reactivated, so the last good generation stays live.

## Alternatives considered

- Re-run module side effects and patch instances in place: replays mutations and leaks external work.
- Always remount: loses form drafts on compatible edits.
- Implicit serialization of all service state: transfers private or non-serializable data.

## Consequences

Route HMR is covered by ADR-17. Compute generations are described below.

## Evidence

- `bun test packages/devtools` (`registry.test.ts`).
- `bun run test:cli` (`scripts/cli-consumer.ts`): TSX, service, form-shape and CSS edits in Chrome; writes `test-results/cli-hmr.json`. Recorded data: `benchmarks/iteration-1.9/hmr.json`.

## Compute generations (iteration 2.6)

The same rule as for routes applies to Rust compute: publish only a complete generation, keep the last good one.

- While serving, the Vite plugin compiles one module per crate with every eligible export (liveness is a production concern) and serves it at `/@joinbud/compute/<module>.wasm`. Server environments read the same file from `.joinbud/compute/dev/`.
- Saving a `.rs` file or `Cargo.toml` in the crate queues a rebuild. Interface discovery and compilation both finish before anything is published; then the interface, the module, the declarations and the generation number change together and the bindings module is reloaded. Saves that arrive during a rebuild are collapsed: an overtaken rebuild does not publish.
- A rebuild that fails publishes nothing. The previous generation keeps serving, a `joinbud:compute` event carries the error, and the same text is sent to Vite's error overlay.
- Publishing a generation deletes the module files of all but that one and the one before it.
- Development bindings are stable proxies. They register their generation with the runtime (`registerCompute`) and call through it by module and export name (`invoke`), so a function imported before an edit reaches the newest module without its importers reloading.
- The runtime accepts only a newer generation. Replacing a generation stops the work running on the old one. A call that was in flight is rejected with `CANCELLED`; it is not run again, so a call with side effects is never replayed.
- A query made with `computeResource` and an owner is computed again on a new generation.
- After a signature change, an old caller's arguments are validated against the new contract (`INPUT_INVALID`); a removed export is `BACKEND_UNAVAILABLE`.
- There are no native handles to migrate: every value crosses by copy.

Evidence: `bun test tests/compute-hmr.test.ts`. The runtime test covers proxies, ordering, an in-flight call stopped within 1.5 s and run once, query recomputation, a signature break and a removed export. The dev-server test runs a real Vite server over a copy of the fixture crate through a save, a compile failure, a signature change and three rapid saves. `bun run test:compute:browser` opens a page of a Vite development server in Chromium, Firefox and WebKit builds: an edit reaches a binding the page already holds, a broken edit shows the overlay while the last good module answers, and a repair answers again without a page reload.

Not covered: Bun's development server does not hot-replace compute; restart it after a Rust edit.
