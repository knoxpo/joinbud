# ADR-22: Initial runtime size and performance budgets

- Status: Proposed (size budgets met; forms performance gap unresolved)
- PRD: §19.5; review item O8 in [the v1.4 review](../reviews/phase-1-v1.4-review.md)

## Context

§19.5 lists design budgets that must be confirmed or amended by an ADR at the first working baseline. This record is supplementary to the twenty §23.2 ADRs. The router budget is ADR-17; editor budgets are ADR-20.

## Measured baseline

From `benchmarks/iteration-1.9/size.json` (`bun run bench:sizes`, `benchmarks/size/run.ts`; Vite/Rolldown minified ESM, gzip level 9, React external):

| Scenario                                        | Budget        | Incremental gzip |
| ----------------------------------------------- | ------------- | ---------------- |
| Signals + DI + React adapter (`apps/ownership`) | 15 KiB        | 4,409 bytes      |
| Optional forms                                  | 20 KiB        | 6,763 bytes      |
| Router + React outlets                          | none (ADR-17) | 6,785 bytes      |

Phase 1 compute overhead is zero: `bun run analyze` and `tests/phase-dependencies.test.ts` reject WASM, compute and Go paths.

## Open item

The invoice 1,000-field validation/edit trace measured 18.55 ms for Joinbud against 1.70 ms for the React control ([measurements](../../benchmarks/iteration-1.9/README.md)). Root cause: every edit and `validate()` swept all ~2,000 nodes. After tracking only nodes that can hold a status, a paired local rerun (30 rounds, Chrome, M1 Max) measured 4.6 ms warm against a 1.2 ms React control, down from 12.3 ms on the same setup. The remainder is whole-value recomputation of 1,000 per-field signals per `validate()`. The archived dataset still shows the pre-fix numbers until `benchmarks/integration/run.ts` reruns on a committed head. One of 1,260 client drafts stayed reachable after three GCs and is unexplained.

## Proposed decision

Accept the 15 KiB and 20 KiB size budgets as confirmed. Keep the performance budget proposed until the forms gap is explained or fixed.

## Alternatives considered

Raising budgets to fit, or removing validation work to pass the trace: §19.5 forbids weakening correctness to meet a budget.

## Evidence

`bun run bench:sizes`, `bun run bench`. A forms profiling result does not exist yet.
