# Implementation status

## Current state on December 16, 2026

Phase 1 is merged and released as 0.1.1. Phase 2 (optional Rust compute, iterations 2.0 to 2.7) is on branch `phase/2-rust-compute`, under review in [draft PR 17](https://github.com/knoxpo/joinbud/pull/17); its record starts at [Phase 2, iteration 2.0](#phase-2-iteration-20-on-december-16-2026) and its open limits are at the end of this page. Phase 3 (Go) has not started. The sections below are dated checkpoints in the order they happened; each describes the tree at that time, and a limit listed in one may be closed in a later one.

## Phase 1 on December 12, 2026

The working branch is `phase/1-foundation` in the original checkout. `main` points to the README-only base `049b935da4e701c81746b95b642e5cef2a116d48`. The three-phase plan and its dependency order are in the [roadmap](../ROADMAP.md). The foundation is under review in [draft PR 1](https://github.com/knoxpo/joinbud/pull/1). The [source ledger](../ROADMAP.md#source-ledger) records the v1.4 PRD, coding handoff and review headers and SHA-256 digests. Their reconciliation with this implementation is the [v1.4 review](reviews/phase-1-v1.4-review.md).

**Local implementation checkpoint.** The clean tree at `48caa0f9a0937b37e622efa87e037e787c65ecdd` was 49 commits, 344 files and 199,263 additions ahead of the immediate base. The comparison includes raw benchmark JSON. The following commands all returned zero on that exact checkout.

| Entry points                                                                             | Observed result                                                                                                                                                                                                                                                                                                                                                                   |
| ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bun run verify:install`, `bun run verify:phase`, `bun run quality`                      | Frozen Bun and Cargo installation, phase dependency and production-asset checks, formatting, lint, Clippy, TypeScript, Rust and rustdoc passed. The Bun integration suite recorded 133 passes and 4,688 assertions. Seven docs regression tests passed. Fourteen archived datasets matched their checksums.                                                                       |
| `test:browser`, `test:react`, `test:forms`, `test:routing`, `test:streaming`, `test:rsc` | Real Chrome rendering, dirty drafts, history, authorization and hydration passed. Bun Web Streams and the Node pipeable fixture passed disconnect and cleanup paths. The separate RSC fixture verified three Flight requests.                                                                                                                                                     |
| `test:cli`, `bench:sizes`, `bun apps/compiled-routes/verify-browser.mts`                 | An isolated consumer exercised install, scaffold, packaging, preview, build and HMR. The two compiler modes passed in Chrome. Core and optional forms remained inside the provisional size budgets. Saved typed route policies now exercise both explicit/lazy and file-authored cases, including rejected types, cancellation and owner retention. [Compiler guide](compiler.md) |
| `test:editor:vscode`, `test:editor:zed`, `bun run --cwd apps/docs test:browser`          | VS Code confirmed the native server, TypeScript and Biome in one edited file. Zed confirmed the three diagnostic providers. Chrome verified search, copy, deep links and all 18 figures. The private docs host built 254 routes with 218 API references and 18 checked examples.                                                                                                  |

The final routing rerun at this implementation SHA added 30 paired observations against the updated generator. Explicit and file route sets matched after an authored ID changed. All 1,380 owner disposals ran. One of 1,260 client drafts remained reachable at the three-GC observation. The evidence record contains the [raw measurements](../benchmarks/iteration-1.9/routing-final.json).

**Zed follow-up.** The [interactive test](zed-verification.md) passed in Zed 1.32.0 using the command palette. TypeScript returned `quantity`. Joinbud, vtsls and Biome received the unsaved edit and then the formatted document. Only Biome received the formatting request. The test verified the saved result after 44 edits. [Recorded session](../benchmarks/iteration-1.L4/zed-interactive.json)

**v1.4 verification.** The [live route test](compiler.md#live-route-edits) rejected a duplicate ID, retained the page and checked seven accepted edits against SSR. This uses explicit reload after preserving the draft. The editor and documentation checkpoint at `052c10a` records 30 pairs of Zed launches and the mixed-root VS Code test. The expanded quality gate passed 136 tests with 4,731 assertions, 12 native session tests, seven documentation regression cases, 20 archived checksums and 256 generated pages. The draft PR records the final tested commit and comparison against main.

The subsequent [mixed Zed run](zed-verification.md#two-projects-and-host-restart) verified isolation and full host restart and brought the archive to 21 datasets. On December 13 the [Zed action run](zed-verification.md#joinbud-action-and-in-window-restart) verified the saved two-site route rename. A replacement Joinbud process then analyzed the saved file in the same Zed window. The archive now holds 30 datasets, after the workspace churn run and the Zed hover and route-navigation runs.

**Current review status.** Separate compiler, editor and evidence reviews were completed. The [follow-up report](foundation-review.md#follow-up-review-on-december-12) records the corrections and limits. The [Ubuntu Foundation job](https://github.com/knoxpo/joinbud/actions/runs/49005041313) passed at `4e4cc6f` after removal of the Linux editor job. Linux graphical testing is deferred at the project owner’s request. On December 13 the M1 Max Zed run verified the saved framework refactor and a replacement Joinbud process in the same window after a manual restart from the language server menu. The full Zed host restart and TypeScript rename were verified separately. Keep the draft open and the optional compute phases on hold.

**Release gates.** All 82 Phase 1 rows of the [acceptance ledger](acceptance.md) are evidenced. The last five (browser-unload policy, structural file-route parity, Zed hover comparison, Zed route-ID completion and navigation, and editor workspace churn) were closed on December 13 after the peer review of pull request 2. The [v1.4 review](reviews/phase-1-v1.4-review.md) records the resolved items. Phases 2 and 3 await their verified parent commits. [Source ledger](../ROADMAP.md#source-ledger) · [Review](foundation-review.md)

| Local checkpoint                                       | Reproduced on the M1 Max                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CLI and developer tooling, `fedb73e`                   | Copied native binaries and local package archives into an isolated consumer. Verified create, type checking, test failure propagation, production build, local packaging, preview and live refresh. Chrome retained a dirty form and active callback on a compatible update, retained the last good generation on failure, and required a remount for an incompatible change. [CLI verification](cli-hmr.md)                              |
| Independent review, `b48f17d` through `fd6be0a`        | Corrected stale route-data commits, lost URL fragments, partial form mutations, retained stream readers, invalid build receipts and native compiler backpressure. Confirmed shared DI/component diagnostics, typed navigation references and contextual outlet names through the native CLI and LSP. [Findings and reproductions](foundation-review.md)                                                                                   |
| Browser, server and workload evidence, `bdc8d4e`       | React, invoice, history, scoped SSR/data, selective hydration, RSC and both React Compiler modes ran in Chrome. Local benchmarks covered 13,320 SSR responses, 240 live edits, and 2,000 keyed owner replacements. The 1,000-field trace measured 18.55 ms for Joinbud and 1.70 ms for the React control. Incremental gzip sizes were 4,409 bytes for the core and 6,763 for forms. [Measurements](../benchmarks/iteration-1.9/README.md) |
| Documentation and quality, `b23ca9e` through `b1564f5` | The docs host built 250 pages including 215 API references and 18 checked examples. Chrome searched and reloaded deep links, copied code and decoded 18 accessible figures. The native documentation gate rejected missing documentation, a broken link, a failing doctest and format drift against the full locked workspace. All 11 native editor sessions passed 15 successive parallel runs after fixing test-directory collisions.   |
| Routing and editor measurements, `5c4597e`             | Recorded 30 paired explicit/file generation and navigation-stage trials, 1,260 committed navigations and 60 denials. Six native editor processes completed 180 unsaved edit sequences. See the [routing data](../benchmarks/routing/README.md) and [editor evidence](editor.md).                                                                                                                                                          |

At the `5c4597e` checkpoint the full quality command passed. The package and integration suite ran 133 tests with 4,682 assertions. The separate Rust workspace tests and doctests passed, along with all seven documentation regression tests. The clean install reproduced 21 JS workspaces and three Cargo workspace members from both lockfiles. The production browser, forms, router, both streaming hosts, RSC, compiler modes, scaffolded consumer and documentation browser commands each passed separately. Thirteen archived datasets passed SHA-256 verification. The isolated VS Code rerun observed the unsaved route, TypeScript completion and rename, and 13 Biome formatting edits. All 26 sampled test processes exited. [Editor host evidence](editor.md)

**Hosted verification.** GitHub accepted the 47 pending commits in a fast-forward from `0db785e` to `7859faa2de1cbd99937cd05fef86a7d8baf30417`. At that checkpoint the draft was 51 commits ahead of main with 345 changed files and 219,978 additions. The first Ubuntu run passed installation, builds, quality, phase isolation and the browser checks through the compiler modes. Its scaffolded consumer timed out waiting for a remount after only two of three same-file hot updates reached Vite. A local Vite probe emitted one change for three writes 15 ms apart and three changes at 100 ms intervals. The consumer test now spaces consecutive saves outside its measurements. [First Ubuntu run](https://github.com/knoxpo/joinbud/actions/runs/48989373216) · [Current draft checks](https://github.com/knoxpo/joinbud/pull/1/checks)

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
| Source coverage              | The v1.4 design announcement and handoff were available. The readable PRD file was v1.1. The three v1.4 originals were subsequently verified.                                                                                                                                                                              |

At this early checkpoint, draft PR 1 targeted main at `0db785ed4f83bd476a25ff1e958e8757c73ac5ef` on the feature branch. GitHub rejected the next push because the active session lacked permission to add the workflow. The subsequent authorization and publication are recorded above.

## Iteration 1.1 on December 12, 2026

Local checkpoint `d6fc1bdfae541fa7f8bd5dd429983fd9fde86ec9` adds dynamic dependency tracking, lazy computations, equal-output suppression, linked and aggregated signals, scoped microtask effects, watches and deterministic cleanup. All 15 package tests passed, including 70 assertions. The complete workspace quality command passed with 27 documented exports and three runnable examples.

The B-SIG workload ran 90 samples across 1, 100 and 10,000 consumers. Every sample checked the expected notifications and values. Median time per write cycle was 2.35 µs, 28.25 µs and 2.98 ms respectively. The [raw B-SIG results](../benchmarks/iteration-1.1/signals.json) record the measured code, workload and environment.

The R0 decision and URL corpus are at `96d068b`. The L0 editor architecture is at `afb17c2`. Runtime router conformance and editor-host launch require their own evidence. Iteration 1.2 scoped DI is under development. The remaining Phase 1 release gates and both optional compute phases are open.

## Foundation checkpoint after the first browser and editor integrations

The immediate-parent comparison at `2f9da39` was 163 files and 22,036 additions against `main`.

| Local commit                     | Evidence                                                                                                                                                                                                                                                         |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `02c6c37` scoped DI              | 10 tests and 59 assertions exercised lookup, override ordering, transactional resolution, ownership and cleanup.                                                                                                                                                 |
| `d3637be` React ownership        | Development Chrome ran Strict Mode replay, isolated roots, an abandoned first resolution, a keyed owner replacement and a selective leaf update. SSR rendered the checked example with zero UI activations.                                                      |
| `dc2e8ff` guarded navigation     | 46 router tests and 145 assertions plus browser history restoration and dirty-draft retention.                                                                                                                                                                   |
| `bb30b6d` native editor analysis | 12 native tests and one doctest passed. Saved-file CLI and stdio diagnostics agreed. A versioned two-file refactor resolved for its original snapshot and a stale action failed.                                                                                 |
| `fa656c4` guarded SSR/data       | 50 router tests passed. A real HTTP fixture in Chrome exercised a guarded document, matching initial hydration, navigation POST, denial and match conflict. The rendered title, URL and draft remained intact on rejection.                                      |
| `643b5bb` recursive forms        | 15 core tests and 104 assertions. Chrome exercised composition with a real IME event stream, accessible error focus inside a closed disclosure, decimal drafts, keyboard selection, keyed row removal and retained attachments.                                  |
| `4e1c332` React outlets          | Chrome opened the named inspector without remounting the invoice draft, denied a dirty exit, closed the inspector with Back and followed the same link after successful submission. A server-rendered checked example emitted the child route and native anchor. |
| `2f9da39` editor hosts           | VS Code 1.150.0 exercised an unsaved edit alongside TypeScript and Biome. Zed 1.32.0 loaded the isolated PH-04 host adapter and started the native executable with stdio arguments.                                                                              |

At that checkpoint, resource adapters, streaming/RSC, compiler transforms and file-route generation, development tooling, broader performance evidence and implementation review still had open gates. The [Ubuntu workflow at `81cb429`](https://github.com/knoxpo/joinbud/actions/runs/48989962232) subsequently passed all steps.

The resource/HTTP/store/interop checkpoint is `a48221e`. Sixteen tests with 88 assertions passed, including aborting a live HTTP request, request-local cache behavior and a real RxJS subscription disposal. At `8139767`, HTTP streaming tests passed on both Bun Web Streams and Node pipeable streams for concurrent requests, delayed cleanup and disconnects. Four snapshot tests passed with 4,028 assertions. Chrome retained the delayed SSR node while the early hydrated sibling advanced to 8, then hydrated the delayed node from 7 and advanced it to 8. The independent Vite RSC fixture passed document and Flight authorization, dirty/pristine replacement and explicit reset checks in Chrome.

## Compiler, editor and documentation verification

At `591a321`, the Rust compiler and Vite host produced one route model for explicit and file authoring. Checked cases included named outlets, inherited parameters, a cold lazy route, rejected stale IDs and keeping the previous generation after a conflict. Chrome exercised explicit and compiler-transformed components with React Compiler both enabled and disabled, and checked original TSX positions. At `33f0961`, the editor read the saved contract and completed build separately from its open buffer. Its six native sessions performed 180 unsaved diagnostic/completion sequences. See the [paired VS Code samples](../benchmarks/iteration-1.L4/vscode.json) and [native samples](../benchmarks/iteration-1.L4/native.json).

Independent review found that a custom loader could supply old deployment data, client hydration could drop the fragment, and a throwing rule attachment could partially update form state. Fixes at `b48f17d` and `cf09d9b` have regression tests. Earlier timing output affected by a mid-run source change was discarded. Runtime measurements after those fixes are kept separately.

The independent locked-install check passed for 21 JS workspaces and three native Cargo workspace members. The private docs host built 207 reference pages, 18 checked example pages and 15 Markdown guides on this checkpoint. Seven coverage regression tests passed. Chrome followed the API search result, copied its code, reloaded the example and decoded all fourteen static architecture figures.

## Phase 2, iteration 2.0 on December 16, 2026

Branch `phase/2-rust-compute` from `v0.1.1`. Scope: the compute contract and the liveness prototype (PRD 20.3).

- `compute/` holds the marker attributes and the accounting fixture in a workspace of its own.
- `joinbud-compiler` answers `computeDiscover` and `computeEntry`; the host exposes `discoverCompute` and `computeEntry`.
- `@joinbud/vite` takes a `compute` option, serves `virtual:joinbud/compute/<crate>`, and writes `joinbud/compute-manifest.json` from the bundled output.
- Eleven liveness cases pass, including a generated entry compiled for `wasm32-unknown-unknown` whose only function export is the one live binding.

Limits at this checkpoint, all closed in later iterations except Windows: a binding call rejects with `BACKEND_UNAVAILABLE` until 2.1; no TypeScript declarations are generated for virtual modules yet, so the fixtures are JavaScript; the manifest has no toolchain hash; `@joinbud/bun` has no compute support; nothing was run on Linux or Windows. Decisions are in ADR-07, ADR-08 and ADR-09.

## Phase 2, iteration 2.1 on December 16, 2026

Scope: the typed bridge (PRD 20.3). TypeScript now calls Rust.

- `compute/joinbud-compute` implements the wire codec and the call plumbing; `compute/joinbud-compute-macros` holds `#[export]` and `#[derive(ComputeType)]`.
- The compiler generates a wrapper per live export and documented TypeScript declarations.
- New package `@joinbud/compute`: validation and encoding, one lazy instantiation, stable error codes.
- `@joinbud/vite` bindings carry their wire signature and declarations are written to `.joinbud/compute/`.
- The contract test calls the compiled fixture through the real plugin output.

Limits at this checkpoint, all closed below: an application must hand the compiled module to `provideCompute` itself, and nothing builds that module for it yet (2.2); there is no worker, so a long call blocks its thread (2.3); cancellation only suppresses delivery; the language server knows nothing about Rust bridges (LSP-20); `@joinbud/bun` has no compute support. CI now requires the `wasm32-unknown-unknown` target for the quality step.

## Phase 2, iterations 2.2 to 2.7 on December 16, 2026

Scope: the rest of PRD 20.3. Rust compute works end to end and stays experimental.

- **2.2 Production build.** `@joinbud/vite` builds twice: an in-memory pass finds the live bindings, then the module is compiled with exactly those and emitted as a hashed asset the bindings load on first use. The final live set must equal the analysed one or the build fails.
- **2.3 Worker.** `{ background: true }` runs a call in one shared worker. A queued call that is cancelled never starts; a running one is interrupted by stopping the worker; `timeoutMs` does the same on a deadline. Measured: a 470 ms call stalls the calling thread for under 10 ms.
- **2.4 Resources and servers.** `computeResource` binds a call to signals with the resource lifecycle. A server build gets its own module inside the bundle. Results transfer to the browser with `bigint`, bytes and non-finite numbers intact.
- **2.5 Native process.** `@joinbud/compute/process` runs a native executable over standard input and output, with restart on exit.
- **2.6 Development.** The dev server compiles and serves the module, rebuilds on save, and publishes only complete generations. Bindings imported before an edit reach the new code; a call in flight on replaced code is cancelled and not replayed.
- **2.7 Comparison.** B-COMPUTE, 30 paired rounds on an Apple M5 Max under Bun 1.4.5, [archived](../benchmarks/iteration-2.7/compute.json). Medians per call: a tiny call is 0.05 µs in TypeScript, 0.28 µs in WebAssembly on the calling thread, 13 µs in the worker and 11 µs in a native process. One million floats in: 543 µs against 986 µs, or 744 µs as a `Float64Array`; one million in and out as a `Buffer<f64>`: 4.3 ms against 1.2 ms, about 3.6 times faster. Two million rounds of 64-bit mixing: 91.5 ms against 2.40 ms, about 38 times faster. First call including compile and instantiate: 1.1 ms; the first call with a million numbers on a new instance, which grows its memory: 1.8 ms. Worker: 64 calls at once take 1.1 ms each on average, stopping a running call 26 µs, the first call on the replacement 1.5 ms. Browser timings for Chrome, Firefox and WebKit are [archived](../benchmarks/iteration-2.7/compute-browser.json): a tiny call takes 1 to 2 µs on the thread and 18 to 36 µs in the worker. The run before slice parameters, in-place writes and reused buffers had 0.51 µs, 2,380 µs and 927 µs for the first three; [the benchmark notes](../benchmarks/README.md) give the cause of each difference, one of which was the scenario charging a new instance's memory growth to the plain-array workload. A sum over a million numbers stays slower than TypeScript by the one copy into the module. Compute pays off only when the work outweighs marshalling.

After 2.7, the items left open were closed:

- **Several crates.** A production build links every crate into one module per environment (A-35). The dev server keeps one module per crate.
- **Native executable.** `computeProcess: true` builds it for a server environment's live set.
- **Bun.** `@joinbud/bun` takes `compute`; `build()` does the two passes.
- **Pruning.** A dead service or unread computed no longer keeps bindings alive (A-30); unreachable members of a module-private service are blanked (A-31).
- **Editor.** The language server reports Rust-side export problems, stale bindings and unexported imports, and navigates from a binding to its Rust function (LSP-20).
- **Browser.** Thread, worker and cancellation pass in Chromium for both bundlers.

Compute-disabled control: default applications contain no compute file, loader or worker, and their bundle sizes are unchanged.

Re-checked on December 16 at `4fad2e7`: `bun run quality`, `cargo test --workspace --locked`, `test:compute`, `analyze`, `verify:phase`, `routes:check`, `docs:check`, `test:compute:browser`, `test:lsp`, `test:cli`, `test:ssr` and `bench:sizes` all returned zero on macOS, and the Ubuntu job passed on the pull request. `benchmarks/compute.ts` reproduced the 2.7 figures within 10% with the same ratios. Bundle sizes for applications without compute: 5,035, 7,634 and 8,801 gzip bytes, unchanged from 0.1.1.

Closed after that check, on December 16:

- **Benchmark protocol (PRD 19, A-43).** B-COMPUTE has 30 paired rounds, three list sizes, cold costs, raw observations and a checksum; `benchmarks/records.ts` verifies the archive.
- **CLI (PRD 18.1).** `joinbud compute check` and `joinbud compute inspect`; `joinbud doctor` reports `cargo` and the WebAssembly target in an application that uses compute.
- **Types.** Enums cross as unions discriminated by `kind`, also as the error of a `Result`. A list of numbers accepts the matching typed array.
- **Errors.** `isComputeError`; development errors carry their generation.
- **Build.** After linking, the module's export list is read and must equal the live set (PRD 14.5 step 8).
- **Development.** A failed rebuild shows in Vite's overlay. Replaced module files are deleted.
- **Tests.** A server bundle computes a result and Chromium shows it without loading WebAssembly, with the same error code and message on both sides. Three hundred calls with 800 kB of arguments do not grow memory, on the thread and in the worker. The native-process queue is bounded at 256. A built server bundle runs from a copy outside the repository with an empty environment. A missing WebAssembly target now fails the compute tests instead of skipping them; set `JOINBUD_SKIP_COMPUTE_TARGET=1` to skip.
- **Release script.** The compute crates' version is checked with the others.

Closed after that, in the working tree on December 16:

- **Types.** `joinbud_compute::Buffer<T>` is a `Vec` in Rust and the matching typed array in TypeScript in both directions (`Buffer<f64>` is a `Float64Array`), copied whole each way; a plain array is refused for a `Buffer` parameter and `Buffer<u8>` is bytes. `Vec<f64>` results stay plain arrays. Enum variants with positional fields cross with fields named `0`, `1` and so on. `#[compute(max = N)]` on a `String`, `Vec` or `Buffer` parameter or field sets its longest accepted length, checked in TypeScript before the call and in Rust when decoding. A compute type that contains itself is refused at discovery, which bounds nesting depth. The server-to-browser transfer encoding carries typed arrays.
- **Streaming compilation.** The runtime uses `WebAssembly.compileStreaming` when the module arrives as a `Response` served as `application/wasm`; otherwise it reads the bytes first.
- **Entry manifest.** The native compiler generates the entry crate's `Cargo.toml` from `cargo metadata`, so every way of writing the `joinbud-compute` dependency is read: table form, workspace inheritance, git, registry. `computeEntry` returns `{ source, manifest }`; `computeEntryManifest` is removed and `buildComputeEntry` writes and compiles the entry crate.
- **Manifest.** The artifact records `lockSha256` (the entry crate's `Cargo.lock`), `configSha256` and, when used, `optimizer`. The process entry records the two hashes and, for a cross build, `target`. `joinbud analyze` prints a Compute section and `--json` has a `compute` key when the build has a compute manifest.
- **Optimizer.** `computeOptimize` (Vite and Bun) runs Binaryen's `wasm-opt -Os --strip-debug` on the linked module before the export check. Off by default; the build fails when it is asked for and missing.
- **Cross target.** `computeProcess: { target: '<rust triple>' }` (Vite) builds the native executable for that target. It needs the target and a linker installed.
- **Bun.** Used as a plain plugin in `Bun.build`, `@joinbud/bun` links only the live set: it bundles once in memory first and checks that the final bundle agrees.
- **CLI.** `joinbud compute build <crate-dir>... [--out <file>]` links every export of the named crates into one `.wasm`, for `provideCompute` or tests. The CLI uses the analysis crate's TypeScript type printer; its own copy is removed.
- **SDK from git.** A crate that depends on `joinbud-compute` by git revision, in table form, builds (`tests/compute-build.test.ts`).
- **Compute-disabled comparison.** An application whose compute import is dead bundles to the same bytes as the same application without compute (`tests/compute-build.test.ts`, "A-40 paired").
- **Browsers.** `bun run test:compute:browser` takes `COMPUTE_BROWSERS=chromium,firefox,webkit` and passed locally in Chrome 159, Firefox 162 and WebKit 27.2; the last two are Playwright's builds, and WebKit is not Safari itself. It also drives a Vite development server page: an edit reaches a binding the page already holds, a broken edit shows the overlay while the last good module answers, and a repair works. `--bench` writes `test-results/compute-browser.json`.
- **Slices and ABI 2.** A parameter may be `&[T]` of numbers, read in place in the argument buffer, which now stays the host's and is aligned by it (`COMPUTE_ABI` 2). Plain arrays of doubles are written straight into the module's memory; the encoder reuses its small buffer and its views of the memory between calls.
- **Benchmark.** `benchmarks/compute.ts` is scenario `b-compute/3`: since `b-compute/2` it has the workload `buffer-1000000` and worker figures for 64 calls at once, stopping a running call and the first call on the replacement worker; `b-compute/3` runs each workload once untimed after switching backend and adds the first call with a million numbers to the cold costs. The archive in `benchmarks/iteration-2.7` is a `b-compute/3` run, with the browser timings beside it.
- **CI.** The Ubuntu job gains a Firefox and WebKit step, and a `compute-windows` job (windows-2025) runs the compute crates' tests and the contract, build, worker, process, resource and hot-replacement tests.

Still open against the PRD:

- **SDK distribution.** `joinbud-compute` is not on crates.io. An application depends on it from the repository by git tag or revision. Publishing needs the owner's instruction.
- **Release record (2.7).** The independent review is recorded in `docs/reviews/phase-2-compute-review.md`; its eight findings are fixed. There is no accepted head and no benchmark tag `bench/p2-rust-compute`; both need the owner's instruction.
- **Benchmark coverage.** The browser timings are loop averages from page clocks, with no raw observations. The paired compute-disabled check compares bundle bytes, not timings.

After that, the open limits were worked through:

- **Member pruning across modules (A-31).** A service exported for other modules is pruned too, when the build can prove it closed: every module that imports it was compiled by the plugin and only injects it and reads named members. An entry module, a dynamic import of the declaring module, a re-export, a namespace import or an importer the compiler did not see retains it whole. It needs the two-pass compute build of `@joinbud/vite`; a third in-memory pass runs when something was closed, so the linked module matches the final bundle.
- **Bun's development server.** `@joinbud/bun` rebuilds a crate when a Rust file is saved and the page takes the new module without a reload; a failed build is printed and the last good one keeps answering. Checked in Chrome, Firefox and WebKit by `bun run test:compute:browser`. Finding the cause showed that Bun evaluates the runtime module again on a later update, so the runtime now keeps its development registry in one place shared by every copy.
- **Stopping a call.** A call with a `signal` or `timeoutMs` runs in the worker unless `background: false` is passed, because running WebAssembly can only be stopped from another thread. Where no worker can be started such a call runs on the calling thread.
- **Binaryen.** `computeOptimize` was run with Binaryen 134. It rejected the module until the build named the WebAssembly features Rust's baseline uses; that is fixed, and the build test runs `wasm-opt` wherever it is installed.
- **Cross target.** `x86_64-apple-darwin` was built from Apple silicon by the build test, which checks the file is a Mach-O for that CPU. It is not run.
- **Editors.** `bun run test:editor:vscode` reads `JB-COMPUTE-001` in a Rust file and `JB-COMPUTE-002` and `-003` in its importer inside VS Code 1.150. The Zed extension now lists Rust, and `bun scripts/zed-test.ts --rust` checks that Zed sends the Rust file to Joinbud and gets `JB-COMPUTE-001` back.
- **Call cost.** Every binding has a `Sync` form, used after `ready()`, that returns without a promise; a plain call on a loaded module takes the same path inside the promise form. A crate can keep data in a `static` between calls, which the fixture and the benchmark row `kept-1000000` show (583 µs against 551 µs in TypeScript). Scenario `b-compute/4`, archived at `263264f`.
- **CI.** Both jobs install the `wasm32-unknown-unknown` target; the Windows job passes.

Open limits:

- A `Sync` call and a call kept on the calling thread with `background: false` cannot be interrupted. This is a platform limit.
- Cross-module member pruning is in `@joinbud/vite` production builds with compute enabled. `@joinbud/bun` and builds without compute prune within one module only.
- Data a crate keeps in a `static` belongs to one instance. The calling thread and the worker each have their own, and a trap, a hot replacement or a new worker starts empty.
- A tiny call costs about five times the same work in TypeScript. What is left is the WebAssembly boundary, the encoding and a 64-bit return value.
- A second save of the same Rust file within about 50 ms of the first can be missed by Vite's file watcher until the next save.
- `@joinbud/bun`: the worker script assumes chunks in the output root. Under Bun's development server a build error shows in the terminal, not in the page.
- `joinbud compute build` does not run the optimizer and does not read the module's export list back.
- Browsers: Chromium, Firefox and WebKit builds pass. Safari itself is untested: its automation is switched off on the development machine and needs the owner to allow it.
- The foreign target is built, not run. No Linux or Windows cross build was tried.
- Windows is exercised by the `compute-windows` CI job. The git-dependency, optimizer and target-triple tests are skipped there.
- Rust diagnostics in the editor describe the saved crate.
- Measured on one macOS machine. CI builds and tests the WebAssembly path on Linux.
