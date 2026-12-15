# ADR-22: Initial runtime size and performance budgets

- Status: Proposed (size budgets met; forms gap narrowed to under 3× the React control, route trace gap open)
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

## Hardening pass, December 16, 2026

Head `9cf2441` against `origin/main` at `614ff01`, same machine, same harness (`benchmarks/integration/run.ts`, 30 paired rounds, Chrome 159, M1 Max). The signal graph moved from closure-built nodes to class nodes with in-place dependency lists, and form controls build `valid`, `invalid`, `pending`, `modified`, `initialValue`, `touched`, `readonly`, `hidden` and their child mappings on first access.

Median milliseconds, invoice with 1,000 quantity fields:

| Measure      | React control | Joinbud before | Joinbud after |
| ------------ | ------------: | -------------: | ------------: |
| Warm trace   |          1.20 |           4.50 |          3.35 |
| Cold trace   |          3.10 |           8.00 |          6.30 |
| Warm mount   |         15.95 |          64.55 |         34.70 |
| Warm release |          0.80 |           6.15 |          3.95 |

The warm trace is 2.8× the control. Mount and release remain 2.2× and 4.9×; each form node still owns about ten signals.

`bun run bench:signals:compare` (`benchmarks/signals-compare.ts`) compares the graph with `@preact/signals-core` 1.15.0 and `alien-signals` 3.2.1, which are root devDependencies used only by that file:

| Workload                              | Before | After | Preact | Alien |
| ------------------------------------- | -----: | ----: | -----: | ----: |
| Create signal + computed (ns)         |    789 |   220 |     83 |    79 |
| Retained per pair (bytes)             |  2,666 | 1,290 |    634 |   650 |
| Chain 1,000 deep (ns per node)        |    939 |    40 |     31 |    19 |
| Fan-in 1,000 wide (ns per write)      | 25,301 | 3,983 |  9,405 | 7,115 |
| Fan-out 1,000 observers (ns/delivery) |     72 |    28 |     29 |    21 |

B-SIG write cycles fell from 2,352 to 839 ns at fan-out 1 and from 2.98 to 0.86 ms at fan-out 10,000.

Incremental gzip bytes after the pass: 5,127 for signals + DI + React (4,425 before), 7,122 for forms (6,925), 8,801 for the router with outlets (8,759).

Still open:

- The route trace is 1.7 ms warm and 7.95 ms cold against 0.4 and 1.5 ms for the control. It was the same before this pass (1.7 and 8.2 ms) and has not been profiled.
- Creation cost and retained memory per signal are about 2.8× and 2× the reference libraries. Each public signal still carries its own bound `peek`, `subscribe`, `set`, `update` and `asReadonly` functions.
- The archived `benchmarks/iteration-1.9` datasets are unchanged; they are checksummed records of earlier heads.

## Proposed decision

Accept the 15 KiB and 20 KiB size budgets as confirmed. Keep the performance budget proposed until the forms gap is explained or fixed.

## Alternatives considered

Raising budgets to fit, or removing validation work to pass the trace: §19.5 forbids weakening correctness to meet a budget.

## Evidence

`bun run bench:sizes`, `bun run bench`. A forms profiling result does not exist yet.
