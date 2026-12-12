# ADR-17: Router benchmark equivalence, isolation, budget and route HMR

- Status: Proposed (measurements exist; no router size budget is pinned and route-disabled isolation and route HMR have no dedicated check)
- PRD: §23.2 item 17, §19.5 optional router row

## Context

§19.5 requires a measured router baseline, an evidence-based budget before release, and proof that a router-disabled app carries no router chunks, listeners or handlers.

## Decision so far

- Measurements: `benchmarks/routing` (`run.mjs`, `typegen.mjs`, `navigation.mjs`, `feature.mjs`, `view.mjs`) runs 30 paired rounds of explicit versus file-authored generation and eager versus deferred navigation. Results: `benchmarks/routing/README.md`, `benchmarks/iteration-1.9/routing-final.json`.
- Size: `benchmarks/size/run.ts` measures the invoice router plus React outlets at 6,785 incremental gzip bytes (`benchmarks/iteration-1.9/size.json`) with no budget assigned.
- The core size scenario (`apps/ownership`) imports no router, which is indirect evidence of isolation only.

## Open decisions

- Pick the router budget from the measured baseline.
- Add a router-disabled fixture asserting zero router chunks, history listeners and server handlers.
- Define and test route HMR migration (ADR-10 covers services only).

## Alternatives considered

- Fold the router into the core 15 KiB budget: §19.5 forbids it.
- Pick a budget before measuring: §19.5 forbids it.

## Consequences

The router cannot be released as within budget until this ADR is accepted.

## Evidence

`bun benchmarks/routing/run.mjs`, `bun run bench:sizes`. No isolation or route HMR test yet.
