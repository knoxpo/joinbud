# Delta requirements ledger

Maps each requirement of the JoinBud Delta PRD v1.0 to the test that proves it. A milestone closes only when every row it owns names a passing test. Tests live in `packages/delta/src/kernel.test.ts` unless noted.

Decisions: [ADR-26](../decisions/ADR-26-delta-standalone-kernel.md), [ADR-27](../decisions/ADR-27-delta-numeric-domain.md), [ADR-28](../decisions/ADR-28-delta-change-and-ownership-semantics.md), [ADR-29](../decisions/ADR-29-delta-graph-algorithm.md).

## M0 — definition

| Deliverable                              | Where                                                            | State |
| ---------------------------------------- | ---------------------------------------------------------------- | ----- |
| Reference evaluator and seeded generator | `packages/delta/src/testing.ts`                                  | done  |
| Versioned §11.1 harness with raw output  | `benchmarks/delta/aggregate.ts`, `results/aggregate-*.json`      | done  |
| Package export design                    | ADR-26; root entry only until M2 adds subpaths                   | done  |
| Dependency and version lock              | zero dependencies; competitors pinned in the root `package.json` | done  |

## M1 — reactive kernel

| Requirement                                 | Test (name starts with)                                                               | State                         |
| ------------------------------------------- | ------------------------------------------------------------------------------------- | ----------------------------- |
| CORE-01 synchronous writes                  | A-01                                                                                  | pass                          |
| CORE-02 lazy, dynamic dependencies          | A-02, A-03                                                                            | pass                          |
| CORE-03 glitch freedom                      | A-04; random dynamic graphs                                                           | pass                          |
| CORE-04 clean reads, equality               | A-01, A-02, A-04                                                                      | pass                          |
| CORE-05 `untracked`, `peek`                 | A-06                                                                                  | pass                          |
| CORE-06 cycles, derived writes              | A-07                                                                                  | pass                          |
| CORE-07 synchronous computations            | A-07                                                                                  | pass                          |
| CORE-08 effects                             | A-08 (two tests)                                                                      | pass                          |
| CORE-09 cached error and retry              | A-07                                                                                  | pass                          |
| CORE-10 `watch`                             | A-14                                                                                  | pass                          |
| CORE-11 `linkedSignal`                      | A-13                                                                                  | pass                          |
| CORE-12 `combine`, `mergeSignals`, `select` | A-11, A-14                                                                            | pass                          |
| CORE-13 scopes                              | CORE-13; A-08                                                                         | pass                          |
| CORE-14 scalar path free of collection code | `benchmarks/delta/size.ts` (2,490 B gzip)                                             | pass                          |
| CORE-15 no internal exposure                | node held under an unexported symbol; `asReadonly` view has no `set` (A-11)           | pass                          |
| TX-01 nested batch                          | A-09                                                                                  | pass                          |
| TX-02 `A -> B -> A`                         | A-11 A-12                                                                             | pass                          |
| TX-07 diamonds under dynamic edges          | A-04; random dynamic graphs                                                           | pass                          |
| TX-08 async misuse, cycles, disposed scope  | A-07, A-08                                                                            | pass                          |
| A-05 deep graph                             | A-05 (10,000 levels; cold first read excepted, ADR-29)                                | pass                          |
| A-10 observation order                      | A-10                                                                                  | pass                          |
| B-01–B-04                                   | `bun run bench:delta` → `results/kernel.json`                                         | measured                      |
| T-01 within 20% of fastest                  | best of 3: `subscribe` 0.85× (JavaScriptCore), 1.19–1.20× (V8); `effect` 0.90×, 1.25× | pass; V8 margin thin (ADR-29) |
| T-06 scalar ≤ 5 KiB gzip                    | `results/size.json`                                                                   | pass                          |

B-04 reclamation after disposal is asserted in M2 (`state.test.ts`, B-04 T-05). A byte figure for retained heap per node is in `results/kernel.json` creation rows of `signals-compare.ts`.

## M2 — stores, atoms, resources

Tests in `packages/delta/src/state.test.ts`.

| Requirement                                 | Test (name starts with)                                                                        | State |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------- | ----- |
| UNI-01 one computed over several primitives | A-20 (collection aggregate joins in M3)                                                        | pass  |
| UNI-02 one snapshot protocol                | A-20: every handle is a `ReadonlySignal`                                                       | pass  |
| UNI-03 no unrelated notification            | A-16, A-17                                                                                     | pass  |
| UNI-04 scope disposal is local              | A-19                                                                                           | pass  |
| UNI-05 atom stores isolate values           | A-15                                                                                           | pass  |
| UNI-06 basic signals need nothing else      | `benchmarks/delta/size.ts`: scalar fixture 2,193 B gzip, no store, atom or resource code       | pass  |
| UNI-07 JoinBud read semantics               | callable read, `peek`, `subscribe`, `set`, `update`, `asReadonly` on every handle (A-13, A-16) | pass  |
| A-15 scopes and atom stores                 | A-15                                                                                           | pass  |
| A-16 field references, sibling isolation    | A-16                                                                                           | pass  |
| A-17 root replacement                       | A-17                                                                                           | pass  |
| A-18 resource cancellation, stale result    | A-18 (two tests)                                                                               | pass  |
| A-19 disposal and leak                      | A-19; B-04 T-05 (WeakRef reclamation of 200 disposed scopes)                                   | pass  |
| A-20 multi-primitive invoice                | A-20                                                                                           | pass  |
| SSR baseline isolation                      | A-47 (20 interleaved request scopes)                                                           | pass  |

Deferred, with reason:

- Resource SSR serialisation (PRD §5.4 "optional"): no consumer until the adapters in M5.
- `store.field` revalidates every live field after any store write (one path walk each); only a changed field notifies. Marked `ponytail:` in `store.ts`; a node per path segment is the upgrade if a profile asks for it.
- Direct property access (`invoice.taxBasisPoints()`) is left to the compiler or an optional facade, as the PRD allows.

## M2–M7

Rows are added when each milestone starts. Requirement groups: COL-01–15 (M3, M4), TX-03–06/09 (M4), A-43–A-50 (M5), CMP-01–07 (M6).
