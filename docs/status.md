# Implementation status

## Iteration 1.0 on December 12, 2026

The immediate parent for Phase 1 is `049b935da4e701c81746b95b642e5cef2a116d48` on main. The local 1.0 checkpoint is `cf578cd78b8adf27bec40c85a6df6f3b1ad6899b`, with 61 changed files and 4,648 additions against main. The measured browser sources are at `0db785ed4f83bd476a25ff1e958e8757c73ac5ef` (local tag `bench/p0-react-baseline`).

| Check on the development Mac | Observed result                                                                                                                                                                                                                                                                                                            |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Frozen install               | Installed 170 packages into a fresh manifest-only workspace from the local cache. Verified four workspace dependency sets and resolved the one-member Cargo workspace offline. Both lockfiles remained identical.                                                                                                          |
| Native compiler              | Built the Rust binary. Two native unit tests, one framing doctest and five JS host integration tests passed. A second call reused a live session. Stale source/build results, malformed frames, process exit, timeouts, limits and restart were exercised.                                                                 |
| Quality                      | The aggregate local check passed, including separate web and native format/lint, declaration emit, TS typechecking, examples, rustdoc and docs site build. Representative bad inputs failed their intended format, lint, TS, rustdoc and docs coverage checks.                                                             |
| Public reference             | Generated 11 API entries and two runnable examples. Six documentation coverage tests passed on the final docs host. Chrome navigated to the reference from search, followed an example, reloaded its deep link and showed an empty result for an unknown term.                                                             |
| React                        | The production browser fixture tested client rendering and two server-rendered initial counts, preserved hydrated buttons and observed independent increments. Network inspection recorded only the document and JS asset. The default application JS measured 220,368 bytes, or 68,918 bytes gzip.                        |
| Baseline                     | Ran 30 alternating paired browser contexts with 480 measured clicks. The median of pair medians was about 0.20 ms for each control. The measurement ends at the observed DOM update. The [raw samples](../benchmarks/iteration-1.0/react-baseline.json) include input hashes, package versions and final output checksums. |
| Phase boundary               | Inspected baseline browser assets, first-party runtime dependency edges and the default Cargo dependency tree. No compute asset or initialization was detected in these paths.                                                                                                                                             |
| Source coverage              | The v1.4 design announcement and handoff were available. The readable PRD file was v1.1. Full current PRD, handoff and peer review headers remain unverified.                                                                                                                                                              |

[Draft PR 1](https://github.com/knoxpo/joinbud/pull/1) targets main. Its last confirmed remote head was `0db785ed4f83bd476a25ff1e958e8757c73ac5ef`. Pushing the next local commit returned GitHub's rejection: `refusing to allow an OAuth App to create or update workflow .github/workflows/foundation.yml without workflow scope`. Hosted CI has not verified the workflow. A GitHub session permitted to push workflow files can fast-forward the existing branch.

## Iteration 1.1 on December 12, 2026

Local checkpoint `d6fc1bdfae541fa7f8bd5dd429983fd9fde86ec9` adds dynamic dependency tracking, lazy computations, equal-output suppression, linked and aggregated signals, scoped microtask effects, watches and deterministic cleanup. All 15 package tests passed, including 70 assertions. The complete workspace quality command passed with 27 documented exports and three runnable examples.

The B-SIG workload ran 90 samples across 1, 100 and 10,000 consumers. Every sample checked the expected notifications and values. Median time per write cycle was 2.35 µs, 28.25 µs and 2.98 ms respectively. The [raw B-SIG results](../benchmarks/iteration-1.1/signals.json) record the measured code, workload and environment.

The R0 decision and URL corpus are at `96d068b`. The L0 editor architecture is at `afb17c2`. Runtime router conformance and editor-host launch require their own evidence. Iteration 1.2 scoped DI is under development. The remaining Phase 1 release gates and both optional compute phases are open.

## Foundation checkpoint after the first browser and editor integrations

The immediate-parent comparison at `2f9da39` was 163 files and 22,036 additions against `main`. GitHub draft PR 1 still points to the earlier published head listed above.

| Local commit | Evidence |
| --- | --- |
| `02c6c37` scoped DI | 10 tests and 59 assertions exercised lookup, override ordering, transactional resolution, ownership and cleanup. |
| `d3637be` React ownership | Development Chrome ran Strict Mode replay, isolated roots, an abandoned first resolution, a keyed owner replacement and a selective leaf update. SSR rendered the checked example with zero UI activations. |
| `dc2e8ff` guarded navigation | 46 router tests and 145 assertions plus browser history restoration and dirty-draft retention. |
| `bb30b6d` native editor analysis | 12 native tests and one doctest passed. Saved-file CLI and stdio diagnostics agreed. A versioned two-file refactor resolved for its original snapshot and a stale action failed. |
| `fa656c4` guarded SSR/data | 50 router tests passed. A real HTTP fixture in Chrome exercised a guarded document, matching initial hydration, navigation POST, denial and match conflict. The rendered title, URL and draft remained intact on rejection. |
| `643b5bb` recursive forms | 15 core tests and 104 assertions. Chrome exercised composition with a real IME event stream, accessible error focus inside a closed disclosure, decimal drafts, keyboard selection, keyed row removal and retained attachments. |
| `4e1c332` React outlets | Chrome opened the named inspector without remounting the invoice draft, denied a dirty exit, closed the inspector with Back and followed the same link after successful submission. A server-rendered checked example emitted the child route and native anchor. |
| `2f9da39` editor hosts | VS Code 1.150.0 exercised an unsaved edit alongside TypeScript and Biome. Zed 1.32.0 loaded the isolated PH-04 host adapter and started the native executable with stdio arguments. |

Resource adapters, streaming/RSC, compiler transforms and file-route generation, development tooling, broader performance evidence and implementation review still have open gates. The full v1.4 file headers and hosted CI are outstanding. Neither compute phase has a proven parent yet.

The resource/HTTP/store/interop checkpoint is `a48221e`. Sixteen tests with 88 assertions passed, including aborting a live HTTP request, request-local cache behavior and a real RxJS subscription disposal. At `8139767`, HTTP streaming tests passed on both Bun Web Streams and Node pipeable streams for concurrent requests, delayed cleanup and disconnects. Four snapshot tests passed with 4,028 assertions. Chrome retained the delayed SSR node while the early hydrated sibling advanced to 8, then hydrated the delayed node from 7 and advanced it to 8. The independent Vite RSC fixture passed document and Flight authorization, dirty/pristine replacement and explicit reset checks in Chrome.
