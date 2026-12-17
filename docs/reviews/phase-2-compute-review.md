# Phase 2 compute: independent review

Date: 2026-12-16. Subject: the Rust compute work on `phase/2-rust-compute`, read by a reviewer that did not write it. The review was a static read of the wire codec on both sides, discovery and code generation, the build pipeline, the transfer codec and the CLI. It ran no builds or tests. The codec was found to agree between TypeScript and Rust.

## Findings and what was done

| #   | Finding                                                                                                                                                          | Outcome                                                                                                         |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| 1   | Liveness matched an export id anywhere in the bundle text, so `b#scale` was found inside `ab#scale`, and `m#a` inside `m#a::f`. An extra export could be linked. | Fixed. The id must stand alone on both sides. `tests/compute-liveness.test.ts` "an id is live only as a whole". |
| 2   | A named enum field called `out` shadowed the encoder's buffer, so the derive did not compile.                                                                    | Fixed. Fields are bound under generated names. The fixture enum `Figure::Label { out }` covers it.              |
| 3   | Decoding a list reserved one element's size in memory for each element a message claimed, up to several times the message size.                                  | Fixed. The reservation is capped at the bytes that remain.                                                      |
| 4   | A result was limited by its item count in TypeScript and not at all in Rust, so the limit depended on the element type.                                          | Fixed. A reply over 16 MiB is refused with `TRANSPORT_ERROR`, the same size limit as for arguments.             |
| 5   | The `max` shape could be typed around a value that does not begin with a length. Not reachable from generated code.                                              | Fixed in the type.                                                                                              |
| 6   | The development watcher would rebuild forever if a compute crate's directory contained the project's `.joinbud` folder.                                          | Fixed. Paths under `.joinbud` are ignored.                                                                      |
| 7   | `joinbud analyze` reported a compute manifest without checking it belongs to the completed build.                                                                | Fixed for manifests that carry a generation (Vite builds). A Bun manifest has none and is reported as found.    |
| 8   | Suspected: the optimizer wrote over cargo's own output, which a later build without the optimizer could then return.                                             | Fixed. The optimized module is written beside it.                                                               |

## Claims judged

| Claim                                                                                        | Verdict                                                     | Note                                                                                                                                       |
| -------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| A production build links exactly what the final bundle calls, and fails otherwise            | Supported after fix 1 for Vite and `@joinbud/bun` `build()` | The plain Bun plugin checks at the end of the build, after Bun has written files. No test forces that mismatch.                            |
| An application whose compute import is dead ships the same JavaScript as one without compute | Supported for a Vite browser build                          | Byte identity is tested there only. The Bun test asserts absence of compute code, not identity. No server build is compared.               |
| Arguments are validated before any module loads, and Rust validates again                    | Supported                                                   |                                                                                                                                            |
| A failed development rebuild keeps the last good module answering                            | Supported                                                   |                                                                                                                                            |
| Worker calls are bounded, cancellable, and a stopped call does not leak the worker           | Mostly supported                                            | The bound is 256 waiting per module. No test observes the stopped worker's termination. An idle worker lives until its module is replaced. |

## Not reviewed

`scripts/compute-browser.ts`, `benchmarks/compute.ts`, `packages/compute/src/process.ts`. Whether `wasm-opt -Os` accepts current rustc output without feature flags was not checked, and Binaryen has not been run against this code. A crate path containing control characters would produce an invalid entry manifest; no injection path was found.
