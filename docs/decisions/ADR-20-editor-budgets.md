# ADR-20: Editor corpus, latency, memory and cache budgets

- Status: Proposed (measurements exist; no budgets are set)
- PRD: §23.2 item 20, LSP-17, A-94
- Detail: [editor architecture](../editor.md)

## Context

LSP-17 requires bounded caches and processes and measured startup, edit-to-diagnostic, completion, CPU and memory against a fixed corpus, compared with equivalent editor runs.

## Decision so far

- Native corpus and runner: `benchmarks/editor.mjs`, raw samples in `benchmarks/iteration-1.L4/native.json`. Six fresh processes: median readiness 3.20 ms, first saved diagnostic 1.99 ms, edit-to-diagnostic 0.41 ms, completion 1.60 ms.
- VS Code paired runs (`bun run bench:editor`, `benchmarks/iteration-1.L4/vscode.json`): completion median 6.07 ms without Joinbud and 6.81 ms with it; native server resident memory 6,864–6,928 KiB.

## Open decisions

- Set latency, memory and restart budgets from these baselines.
- Add Zed latency measurements; `bench:editor` covers VS Code only.
- Native-origin mapping for compute is Phase 2.

## Alternatives considered

- Budgets before measurement: LSP-17 asks for evidence first.
- Comparing against a mock client: not evidence of host behaviour (WS-08).

## Consequences

The editor track cannot claim LSP-17 compliance until budgets are accepted.

## Evidence

`bun benchmarks/editor.mjs`, `bun run bench:editor`. No budget assertions yet.
