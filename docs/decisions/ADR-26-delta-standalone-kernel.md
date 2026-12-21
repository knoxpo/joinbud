# ADR-26: Delta is a standalone kernel, written from scratch

- Status: Accepted (M1 kernel built and tested; integration with `@joinbud/signals` deferred to Delta M7)
- Scope: `packages/delta`
- Source: JoinBud Delta PRD v1.0 §0.1, §2.2 D-02/D-07/D-11, §3; owner decision of 21 December 2026
- Ledger: [delta-ledger](../specification/delta-ledger.md)

## Context

`@joinbud/signals` already exports the PRD's M1 surface (`signal`, `computed`, `batch`, `untracked`, `linkedSignal`, `combine`, `mergeSignals`, `select`, `effect`, `watch`, `createReactiveScope`, `flushEffects`). Moving that code into Delta would have given one graph and no duplication. The owner chose otherwise: Delta must be platform-agnostic, as light as the PRD states, and portable to Rust and then to other languages, so it starts clean and the existing package is left alone.

## Decision

- `packages/delta` is written from scratch. It does not import, move or re-export `@joinbud/signals`, `@joinbud/store` or `@joinbud/resource`, and they do not import it.
- `@joinbud/delta` has no `dependencies` and no `peerDependencies`. Source files import only relative paths. `kernel.test.ts` ("ADR-26") fails on either.
- The runtime uses ECMAScript built-ins only. The single scheduling primitive is `Promise.resolve().then`, replaceable through `ReactiveScopeOptions.schedule`. The build uses `lib: ["ES2023"]` and `types: []`, so a DOM or Node global does not typecheck.
- The existing kernel is a behaviour reference and a benchmark competitor, nothing more.
- The package is `private` until the M7 release gate.

## Deviations from `@joinbud/signals` behaviour

| Topic                                 | `@joinbud/signals`       | Delta                                                      | Why                                          |
| ------------------------------------- | ------------------------ | ---------------------------------------------------------- | -------------------------------------------- |
| `set` detached (`const { set } = s`)  | works (bound per signal) | throws                                                     | one closure per signal instead of two        |
| Cycle message                         | named path               | path of derive function names, `<computed>` when anonymous | no name field on every node                  |
| Render capture (`captureSignalReads`) | exported                 | absent until the React adapter (M5) needs it               | not in PRD §4.1                              |
| `effect` outside `scope.run()`        | —                        | throws                                                     | PRD D-07: explicit ownership, no global root |

## Consequences

Two reactive graphs exist in the repository and do not observe each other. A signal from one read inside a computed of the other is not tracked. Decided in [ADR-33](ADR-33-delta-integration-and-release.md): the two stay separate with no bridge, and `@joinbud/signals` is later deprecated in favour of Delta.

## Evidence

`bun test packages/delta` (17 tests, including the dependency audit).
