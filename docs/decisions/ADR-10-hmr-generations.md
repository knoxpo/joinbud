# ADR-10: HMR generation publication and declared-state migration

- Status: Accepted for TypeScript services and forms; compute generations deferred to Phase 2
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

Route HMR is covered by ADR-17. Compute generation staging waits for Phase 2.

## Evidence

- `bun test packages/devtools` (`registry.test.ts`).
- `bun run test:cli` (`scripts/cli-consumer.ts`): TSX, service, form-shape and CSS edits in Chrome; writes `test-results/cli-hmr.json`. Recorded data: `benchmarks/iteration-1.9/hmr.json`.
