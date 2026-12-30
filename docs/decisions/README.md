# Architecture decision records

PRD v1.4 §23.2 requires twenty ADRs before dependent code. ADR-01 to ADR-20 follow that list in order. ADR-21 and ADR-22 are supplementary records for repository-shape deviations (§5.1–5.2) and the §19.5 runtime budgets. ADR-23 records the AOT and JIT strategy added after 0.4.0, and ADR-24 its native follow-up.

Status rules used here:

- **Accepted**: the repository implements the decision and a named test or command exercises it.
- **Proposed**: the decision is open, deferred to a later phase, or lacks evidence.

Each record states context, the decision as implemented (with file paths), alternatives, consequences and evidence. The earlier summary table is in [ROADMAP.md](../../ROADMAP.md#architecture-decisions); topic guides in `docs/*.md` hold the detail.

| ADR                                                    | Topic                                                                 | Status                                  |
| ------------------------------------------------------ | --------------------------------------------------------------------- | --------------------------------------- |
| [01](ADR-01-compatibility-matrix.md)                   | Version and host compatibility matrix, RSC host                       | Accepted                                |
| [02](ADR-02-reactive-scheduler.md)                     | Reactive scheduler, exceptions, equality, disposal order              | Accepted                                |
| [03](ADR-03-react-scope-ownership.md)                  | React tentative and committed scope ownership                         | Accepted                                |
| [04](ADR-04-form-model.md)                             | Form model, statuses and reset identity                               | Accepted                                |
| [05](ADR-05-snapshot-and-streaming.md)                 | Snapshot codec, streaming boundaries, request context                 | Accepted                                |
| [06](ADR-06-native-compiler-protocol.md)               | Native compiler protocol and process lifecycle                        | Accepted                                |
| [07](ADR-07-liveness-and-pruning.md)                   | Liveness extraction and safe pruning subset                           | Accepted                                |
| [08](ADR-08-compute-abi.md)                            | Compute ABI                                                           | Accepted                                |
| [09](ADR-09-native-linking.md)                         | Consolidated native linking                                           | Accepted                                |
| [10](ADR-10-hmr-generations.md)                        | HMR generations and state migration                                   | Accepted                                |
| [11](ADR-11-go-target.md)                              | Go target and runtime                                                 | Proposed (Phase 3)                      |
| [12](ADR-12-quality-and-docs-tooling.md)               | Formatting, lint, TSDoc and docs tooling                              | Accepted                                |
| [13](ADR-13-url-tree-grammar.md)                       | Routing URL-tree grammar                                              | Accepted (format freeze pending review) |
| [14](ADR-14-route-ownership-and-guards.md)             | Route instances, guards, cancellation, POP restoration, React binding | Accepted                                |
| [15](ADR-15-route-discovery-and-typegen.md)            | Route discovery, typegen and query policy                             | Accepted                                |
| [16](ADR-16-router-server-protocol.md)                 | Router server data protocol and hydration                             | Accepted                                |
| [17](ADR-17-router-benchmarks-and-budget.md)           | Router benchmarks, isolation and budget                               | Proposed                                |
| [18](ADR-18-language-server-and-shared-analysis.md)    | LSP subset and shared analysis (LSP in `joinbud-cli`)                 | Accepted                                |
| [19](ADR-19-editor-adapters.md)                        | VS Code and Zed adapters, PH-04 isolation                             | Accepted                                |
| [20](ADR-20-editor-budgets.md)                         | Editor latency and memory budgets                                     | Proposed                                |
| [21](ADR-21-repository-shape-deviations.md)            | Deviations from PRD §5.1–5.2                                          | Mixed                                   |
| [22](ADR-22-runtime-size-and-performance-budgets.md)   | Runtime size and performance budgets (§19.5)                          | Proposed                                |
| [23](ADR-23-aot-and-jit-modes.md)                      | AOT and JIT modes for the framework                                   | Proposed (strategy)                     |
| [24](ADR-24-native-rust-emitter.md)                    | Rust emitter for JoinBud Native (Phase B)                             | Proposed (B0 measured)                  |
| [25](ADR-25-function-decorators.md)                    | Decorators on functions                                               | Accepted                                |
| [26](ADR-26-delta-standalone-kernel.md)                | Delta is a standalone kernel, written from scratch                    | Accepted                                |
| [27](ADR-27-delta-numeric-domain.md)                   | Delta numeric domain for incremental aggregates                       | Accepted                                |
| [28](ADR-28-delta-change-and-ownership-semantics.md)   | Delta change, snapshot and ownership semantics                        | Accepted                                |
| [29](ADR-29-delta-graph-algorithm.md)                  | Delta graph algorithm and its measured cost                           | Accepted                                |
| [30](ADR-30-delta-ordered-views-joins-transactions.md) | Delta ordered views, joins and transactions                           | Accepted; `transaction` experimental    |
| [31](ADR-31-delta-framework-adapters.md)               | Delta framework adapters and devtools                                 | Accepted (React, Angular)               |
| [32](ADR-32-delta-native-tooling.md)                   | Delta native tooling: diagnostics yes, compiled plans no              | Accepted                                |
| [33](ADR-33-delta-integration-and-release.md)          | Delta integration with JoinBud, and release readiness                 | Proposed                                |
| [34](ADR-34-delta-rust-port.md)                        | Delta for Rust                                                        | Accepted                                |
| [35](ADR-35-gate-standalone-engine.md)                 | Standalone feature engine                                             | Accepted (core)                         |
| [36](ADR-36-gate-bucketing.md)                         | Rollout bucketing                                                     | Accepted                                |
| [37](ADR-37-gate-invalidation.md)                      | Feature caching, conflicts and notification                           | Accepted                                |
| [38](ADR-38-gate-delivery.md)                          | Feature providers, modules and projections                            | Accepted                                |
| [39](ADR-39-gate-integrations.md)                      | Feature integrations with frameworks, router, DI and OpenFeature      | Accepted                                |
| [40](ADR-40-gate-control-plane.md)                     | Feature control plane                                                 | Accepted                                |
| [41](ADR-41-gate-build-exclusion.md)                   | Build-time exclusion of feature implementations                       | Accepted                                |
| [42](ADR-42-gate-tools.md)                             | Feature command line and admin console                                | Accepted                                |
| [43](ADR-43-gate-rust-evaluator.md)                    | Feature evaluator for Rust                                            | Accepted                                |
| [44](ADR-44-gate-server.md)                            | Self-hosted feature server                                            | Accepted                                |
| [45](ADR-45-interactive-cli.md)                        | Interactive command line, features and monorepos                      | Accepted                                |
| [46](ADR-46-delta-host-listeners.md)                   | Delta host listeners                                                  | Accepted                                |

## Changing a decision

Edit the ADR in the same change as the code, update its status and evidence, and rerun the commands it lists. Do not mark a record Accepted on the strength of a passing build that does not exercise the decision.
