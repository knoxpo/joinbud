# Features requirements ledger

Maps each goal and acceptance criterion of the JoinBud Features PRD to the check that proves it. A phase closes only when every row it owns names a passing check. Test names refer to `packages/features/src/features.test.ts` unless noted.

Decisions: [ADR-35](../decisions/ADR-35-features-standalone-engine.md), [ADR-36](../decisions/ADR-36-features-bucketing.md), [ADR-37](../decisions/ADR-37-features-invalidation.md), [ADR-38](../decisions/ADR-38-features-delivery.md), [ADR-39](../decisions/ADR-39-features-integrations.md), [ADR-40](../decisions/ADR-40-features-control-plane.md), [ADR-41](../decisions/ADR-41-features-build-exclusion.md). Behavior: [semantics](../../spec/features/v1/semantics.md).

## Acceptance criteria

| ID   | Subject                           | Check                                                                                           | State         |
| ---- | --------------------------------- | ----------------------------------------------------------------------------------------------- | ------------- |
| A-01 | Standalone use                    | A-01; `scripts/features/pack-smoke.ts` installs the tarball outside the workspace               | pass          |
| A-02 | No dependencies or host APIs      | A-02                                                                                            | pass          |
| A-03 | Typing and portable schema        | A-03; `types.test.ts`; `invalid.json`, also run against `schema.json`                           | pass          |
| A-04 | Labs choices cannot bypass        | A-04, including the property test                                                               | pass          |
| A-05 | Deterministic, monotonic          | A-05; `rollouts.json`                                                                           | pass          |
| A-06 | Unavailable modules never load    | A-06 and `activation` in `runtime.test.ts`                                                      | pass          |
| A-07 | Dependency graph and conflicts    | `decisions.json`; `invalid.json`; the long-chain test                                           | pass          |
| A-08 | Atomic revisions, last known good | A-08, also in `runtime.test.ts` for providers                                                   | pass          |
| A-09 | Granular subscriptions            | A-09; the retention test                                                                        | pass          |
| A-10 | SSR and tenant isolation          | tenants in A-08; A-10 in `packages/features-server/src/index.test.ts`                           | pass          |
| A-11 | Failure behavior                  | A-11, also in `runtime.test.ts`; expiry and identity cases in the fixtures                      | pass          |
| A-12 | Framework integration             | `scripts/features/browser.ts`; unit tests of each adapter package                               | pass          |
| A-13 | Governance                        | A-13 in `packages/features-server/src/control.test.ts`; `analysis.test.ts`                      | pass          |
| A-14 | Static exclusion                  | `tests/features-build.test.ts` with Vite and Bun; `build.test.ts`                               | pass          |
| A-15 | Budgets and benchmarks            | A-15 for size; `benchmarks/features/results/evaluate.json`, checked by `benchmarks/archived.ts` | pass          |
| A-16 | Cross-language conformance        |                                                                                                 | open, phase 7 |

## Goals

| ID   | Goal                       | Covered by       |
| ---- | -------------------------- | ---------------- |
| G-01 | Universal typed evaluation | A-01, A-02, A-03 |
| G-02 | Kinds and selection        | A-03, A-06       |
| G-03 | Use cases                  | A-04, A-05, A-13 |
| G-04 | Authority and eligibility  | A-04             |
| G-05 | Portable, deterministic    | A-05, A-16       |
| G-06 | Offline, atomic, safe      | A-01, A-08, A-11 |
| G-07 | Granular reactivity        | A-09, A-12       |
| G-08 | Lifecycle and audit        | A-08, A-13       |
| G-09 | Orchestration              | A-06, A-12       |
| G-10 | Optional control plane     | A-13             |
| G-11 | Measured and maintainable  | A-15             |
