# Joinbud implementation roadmap

## Basis and scope

Plan recorded before iteration 1.0 on `phase/1-foundation`. The starting checkout was unborn on main, had no working files or repository instructions and pointed at `git@github.com:knoxpo/joinbud.git`. GitHub's authenticated repository query returned `isEmpty: true`. The README-only base is `049b935da4e701c81746b95b642e5cef2a116d48`. SSH returned `Permission denied (publickey)`. HTTPS through the existing GitHub CLI session worked.

## Source ledger

The desktop reader retrieved the December 12 design conversation. Its latest revision announcement identifies the PRD, handoff and review as v1.4. The preceding revision announcements specify v1.3 routing and v1.2 Fumadocs. The reader also returned two historical PRD attachments whose headers identify v1.0 and v1.1. The v1.1 PRD SHA-256 is `d96f2d809305994a103db87c3dc52237624a886eaaac8d3806fa6befc6b2f9ff`. Its §§5–7, 13, 16–21 and 23 supply the base contracts, iteration order, ADR topics and acceptance definitions used below. Later conversation decisions take precedence where requirements changed. [Design conversation](https://chatgpt.com/c/6b1ce6fe-9444-83ee-8231-3f13b7d62c2c)

| Requested v1.4 original | Exact-ID lookup result |
| --- | --- |
| [Joinbud_PRD.md](https://chatgpt.com/library?file_id=libfile_20479685d4848191a2931ccf847d9408&account_id=d0492df4-ce5f-4869-8188-79f7086189ff) | Desktop preview queued. No v1.4 file contents or digest returned. |
| [Joinbud_Coding_Agent_Handoff.md](https://chatgpt.com/library?file_id=libfile_ba6dc01168848191b8051fec66350fba&account_id=d0492df4-ce5f-4869-8188-79f7086189ff) | Desktop preview queued. No v1.4 file contents or digest returned. |
| [Joinbud_Peer_Review.md](https://chatgpt.com/library?file_id=libfile_10a9007c601c81918304287806196c62&account_id=d0492df4-ce5f-4869-8188-79f7086189ff) | Desktop preview queued. No v1.4 file contents or digest returned. |

The user-supplied handoff and the design conversation support starting implementation. Reconcile the current originals before reporting complete coverage of their numbered criteria. Keep the original revision headers and fingerprints with the source record once retrieved. The design review covers the specification. Each phase needs a separate review of its implementation.

## Architecture decisions

The first twelve topics follow §23.2 of the historical PRD, with v1.2 documentation tooling applied to decision 12. The router and editor rows implement the later design amendments. Decisions with multiple viable choices stay open until their listed proof exists.

| Decision | Implementation choice or decision due | Proof before dependent sign-off |
| --- | --- | --- |
| 01 · Compatibility | Pin the Bun, React, TypeScript, Rust, Vite, quality tools and browser matrix in 1.0. Choose one named RSC host before 1.6. | Lockfiles, official version sources, clean install, browser and server fixture. Test RSC with that host's flight and client-boundary path. |
| 02 · Reactivity | Specify synchronous reads, dynamic dependency tracking, equality, scheduling, batching, exception recovery and disposal order before 1.1. | Dynamic, diamond, cycle, cleanup and throwing batch cases with deterministic flush. |
| 03 · Ownership | Resolve services from their providing injector. Separate render-time reads, activation on commit and eventual disposal. Choose a replay-safe finalization strategy before 1.3. | Failed factories, overrides, speculative render inside an active parent, replay, prop freshness, abandoned work and independent roots. |
| 04 · Forms | Specify recursive controls, authoritative baseline, array row identity, aggregate statuses and reset behavior before 1.4. | Nested edits/reorder/reset, stale handles after removal, rejected validation and submission of a validated revision. |
| 05 · Transfer | Specify request scope keys, allowed data codecs, immutable initial snapshot and streaming lifetime before 1.6. | Interleaved requests, stream finish/abort, delayed boundaries, payload validation and redaction. |
| 06 · Native tool | Choose frame encoding, size limits, process lifecycle and cache hashes in 1.0. Fix plugin order before 1.7. A persistent native process keeps the compiler outside browser bundles. | Protocol and version validation, multi-file and environment interleaving, timeout, restart, stale result rejection and bounded input. |
| 07 · Reachability | Specify supported liveness evidence and conservative retention, including exposed library APIs and lazy/worker entry points. | Dead and live callers, escaped callbacks, side effects, explained retention and final-link reconciliation. |
| 08 · Compute ABI | In Phase 2 select representations, error codes, copy/transfer/borrow rules and cancellation semantics for the shared versioned contract. | Bigint/range/error round trips, isolation and invalid JS inputs across adapters. |
| 09 · Native linking | Link one artifact per language and compatible target/configuration, with diagnostics for incompatible dependency graphs. | Inspect final exports and assets and demonstrate the zero-live-export case. |
| 10 · HMR | Specify stable token identity, last-good atomic publication and state migration, then extend this to compute generations. | Rapid edits, failed rebuild, in-flight work and mutation non-replay. |
| 11 · Go | In Phase 3 pin the Go toolchain and its matching browser runtime and define server process ownership. | Clean browser bootstrap, SSR, process restart, package/module behavior and Go-disabled build. |
| 12 · Quality | Use Biome and independent TypeScript checks. Inventory exported symbols and members. Build reference pages in private Fumadocs React Router/Vite with JS-only highlighting/search, preserve TSDoc and typecheck examples. | Deliberately break representative checks, then verify the repaired tree. Inspect docs assets and ordinary consumer dependencies. |
| Routing · 1.R0 | Choose canonical URL/outlet grammar, escaping, pathless-owner addressing, precedence, guard ordering and history recovery. Use one route model across both authoring modes. | Round-trip and malformed URL corpus, sibling instances with reused outlet names, matching server/client plans. |
| Editor · 1.L0 | Give the native compiler and native LSP one analyzer. Track document revision, analysis generation, generated-contract generation and running build independently. | Compare compiler/editor rule codes, pending unsaved contracts, versioned actions, TS and Biome coexistence in both editors. |

## Phase 1 • foundation

Build the shared ownership contracts before their consumers. Work on independent tracks may overlap after the relevant prerequisites are proven. The evidence column is a completion condition. A command exiting successfully without exercising its contract supplies no evidence.

| Iteration | Deliverable | Acceptance evidence |
| --- | --- | --- |
| 1.0 | Bun workspaces, React/TypeScript baseline, Vite browser and server fixtures, persistent framed native Rust tool, private docs host, independent quality commands | Fresh locked JS/Cargo builds; lint, typecheck, tests and docs individually; browser interaction, SSR HTML, protocol round trips and error cases, negative gate fixtures, B0/B1 baseline |
| 1.1 | Signal dependency tracking and lifecycle | Propagation, cleanup, changing dependencies and deterministic disposal |
| 1.2 | Functional scoped DI | Typed tokens/providers, scoped resolution, isolation and destruction across nested owners |
| 1.3 | Explicit React scope and service ownership | User-facing component fixture, Strict Mode, subscription cleanup and independent roots |
| 1.4 | Recursive forms | Nested field/object/array updates, dirty state, reset and validation |
| 1.5 | Resources and adapters | Cancellation, superseding work, errors and disposal tested through public APIs |
| 1.6 | Per-request SSR and matching hydration; separate RSC fixture | Concurrent distinct requests, hydration parity, actual RSC server/client boundary run |
| 1.7 | Shared Rust compiler analysis and Vite integration | Source edit, diagnostics, generated TS checked by consumer, real development and production Vite entries |
| 1.8 | CLI and hot reload | Invoke the workspace CLI and observe a live edit propagate without stale registrations |
| 1.9 | Hardening and comparison | Reproducible browser/server benchmarks against the React baseline; record versions, workload, samples and results |

### Iteration 1.0 implementation and exit criteria

1. Record checkout, base SHA, tool versions, support matrix and official version evidence. Establish the single root Bun and Cargo lockfiles. Put browser runtime, host-only compiler adapter, Vite integration, docs app and fixtures on separate package boundaries.
2. Start one native compiler per host session. Use protocol version 1, a request ID, process session ID, per-source/environment revision, whole-build generation, method, environment, source ID, content/options hashes and validated payload. Reserve stdout for frames and stderr for diagnostics/logging outside the protocol. Exercise multiple frames on one process plus version, framing and payload errors. Record restart/timeout/interleaving coverage under A-26 as it lands.
3. Run a React/Vite fixture in a real browser. Render through a server entry and verify observable interactions and corresponding HTML. Establish B0/B1 workload and checksums before optimization. Defer claims about Joinbud rendering and RSC until the respective integrations run.
4. Expose independent Bun commands for dev, build, tests, browser, SSR, Biome format/lint, typechecking, docs generation/check/build, examples, bench, analyze and phase verification as their backing work becomes executable. Local formatting may write. CI and the quality aggregate must propagate child failures and leave tracked source unchanged. Add rustfmt, Clippy, rustdoc/doctests and native tests. Exercise representative defects to prove enforcement.
5. Inventory the actual public exports and members at the initial milestone. Generate reference material from that inventory, check links, run checked examples against public entry points and audit the private docs bundle's search/highlighting assets. Record commands, failures and unsupported targets in the milestone log. Close 1.0 only after the locked build, real fixtures, negative checks, phase-boundary audits and baseline report run.

### Routing workstream

Track ROUTE-01–ROUTE-25 and A-54–A-80 as source acceptance ranges. R0 starts before router code. R1 depends on R0 and 1.1. R2 needs scoped DI. R3 needs React ownership/forms, R4 needs request isolation and R5 needs compiler integration. R6 and 1.9 join before Phase 1 sign-off.

| Iteration | Story and observable outcome |
| --- | --- |
| 1.R0 | Specify URL/outlet grammar, encoding, nested/named outlet ownership, inheritance, query codec errors and canonicalization, with match and rejection examples. |
| 1.R1 | Match the common route model headlessly. Preserve stable route IDs and inherited parameters. Support separate loadChildren and loadComponent without a required kind discriminator. |
| 1.R2 | DI-backed typed navigation exposes distinct current-route leave and candidate-route entry/resolver contexts with explicit abortSignal. Cancel or supersede a transition and preserve dirty drafts and committed state. |
| 1.R3 | Render route-owned primary/named outlets, links and forms through React. Exercise navigation from a dirty form in a browser. |
| 1.R4 | Independently recognize and authorize server SSR/data requests. Compare expected route/outlet plans before resolution, return `route-match-conflict` on mismatch and keep the committed page. Test explicit recovery, denial, redirect termination and matching client-only fallback or configuration error during initial hydration. |
| 1.R5 | Rust analysis/typegen compiles explicit and optional file authoring to the same model. Typecheck positive and rejected links/parameters. |
| 1.R6 | Run integrated lazy, nested and named navigation, history, cancellation, direct SSR/data access and hydration; retain traceable results. |

### Editor workstream

Track LSP-01–LSP-20 and A-81–A-96. L0 depends on the native tool boundary. L1–L3 use the shared analyzer and CLI. L4 includes the routing and typegen results.

| Iteration | Story and observable outcome |
| --- | --- |
| 1.L0 | Specify native stdio startup, workspace discovery, capability negotiation and analyzer version compatibility. |
| 1.L1 | Implement the native server, versioned overlays, positions, cancellation and isolated analysis sessions. Exercise `joinbud lsp --stdio` and `joinbud doctor --editor` through the CLI. |
| 1.L2 | Analyze versioned unsaved files with diagnostics, completion, hover, definition, references and safe code actions. Preview a route-ID refactor and reject stale edit versions. Show pending state until a saved change successfully regenerates ordinary TypeScript contracts. |
| 1.L3 | Launch the native server from VS Code and Zed. Isolate any PH-04 adapter and verify default build dependencies. |
| 1.L4 | Exercise real editor wiring with TypeScript and Biome enabled, test conflicting edits and diagnostic ownership, record editor versions and results. |

## Phase 2 · optional Rust compute

Branch from the proven Phase 1 head. These eight ordered stories follow PRD §20.3. Include Rust bridge signatures, ABI diagnostics, generated-binding origins and native build status in the existing editor tooling.

| Iteration | Story | Exit evidence |
| --- | --- | --- |
| 2.0 | Define versioned language-neutral compute IR and eligible Rust exports. Prototype TS virtual bindings and bundler liveness. | Drop dead wrappers, retain library, lazy, worker and escaped entry points, and produce zero compute output for an empty live set. |
| 2.1 | Generate typed declarations, docs and runtime codecs from one contract. Validate fixed-width numbers, bigint, nullability, records and errors. Resolve crate context and load WASM on demand. | TS and JS conformance, rejected signatures and invalid inputs, deterministic declarations, deduplicated first initialization. |
| 2.2 | Generate a coherent two-pass production build. Consolidate live Rust exports per target/configuration. Reconcile the final JS live set with the link manifest. | Inspect native exports and client/server artifacts for live, dead and conservatively retained cases. A changed generation reconverges or fails visibly. |
| 2.3 | Run background work through bounded worker queues. Distinguish cancellation of queued work, suppression of stale results and actual interruption. Define buffer and instance ownership. | UI remains responsive under load, transfer/detachment matches the documented contract and repeated work releases memory. |
| 2.4 | Implement compute resources and server WASM execution, approved result transfer and client lazy loading. | Browser and SSR produce matching values and errors, including exact integers. Concurrent requests stay isolated and hydration reuses valid results. |
| 2.5 | Build and test the optional server-native adapter on the declared Bun/host matrix, using the selected native process or Node-API backend. | Clean local packaging/consumer runs, restart behavior and a target-by-target support record. |
| 2.6 | Stage compatible artifacts and ABI generations behind stable proxies. Publish only the latest complete build and retain the previous good generation after failure. | Rapid saves, signature changes, active jobs, rejected stale results and zero automatic mutation replay. |
| 2.7 | Re-run foundation gates and compare disabled compute, equivalent TS work and Rust compute. Independently review supported target claims. | Raw cold, warm, worker and native results, cost of initialization/marshalling, zero compute overhead when disabled, accepted head SHA. |

## Phase 3 · optional Go compute

Branch from the proven Phase 2 head. These five ordered stories follow PRD §20.4. Extend the shared analyzer's adapter status and bridge diagnostics for Go. Existing Rust and Go language tooling retains ownership of source-language editing.

| Iteration | Story | Exit evidence |
| --- | --- | --- |
| 3.0 | Analyze Go in its module and package context and translate eligible exports into the existing IR. Add phase-gated gofmt, vet, exported docs and executable examples. | Go/Rust parity for docs, errors and precision. Earlier builds still work on a machine without Go. |
| 3.1 | Add a bounded persistent native Go server process using the bridge contract. Define lifecycle, authorization context, cancellation and restart. | Crash, overload and restart exercise the real adapter. Exact integers survive process transport. |
| 3.2 | Generate the browser Go entry, matching JavaScript support runtime, consolidated WASM and optional worker loading. Retain required package initialization. | Real browser bootstrap, controlled reachability, measured footprint/startup/memory. Treat WASI and TinyGo as separate target contracts. |
| 3.3 | Implement generation-scoped hot replacement and SSR result transfer using package-aware builds. | Keep previous good builds, discard stale generations, avoid replay and hydrate from matching request data. |
| 3.4 | Exercise standalone and mixed adapters, local packaging and clean consumer installations. Run earlier phase suites on the final tree. | Go-disabled isolation, comparable runtime and packaging costs, source/toolchain/SHAs, applicable A-28–A-43 and independent review. |

## Acceptance ledger

Entries below identify **required evidence**. The Phase 1 status record tracks which checks actually ran. A-01–A-51 have individually defined rows in the inspected v1.1 §21. The conversation confirms the scope and counts of newer cases. The coding handoff supplies their ranges. Exact newer per-ID wording remains pending retrieval of the v1.4 originals.

| Source criteria | Behavior to prove | Checkpoint |
| --- | --- | --- |
| A-01, PH-04 | Inspect dependency graphs, produced assets and runtime requests for the default app/native tools. Isolate the registration/launch-only Zed WASM adapter from the default Cargo and app builds. | 1.0, 1.L3, 1.9 |
| A-02–A-05 | DI scope identity and owner resolution, failed/cyclic factories, Strict Mode and abandoned render. | 1.2–1.3 |
| A-06–A-10 | Selective leaf publication, dynamic tracking, diamond equality, nested/throwing batches and committed props. | 1.1, 1.3 |
| A-11, A-12 | Diagnose unsafe generated hook placement. Reject obsolete results in resource transitions. | 1.7, 1.5 respectively |
| A-13–A-20 | Recursive shape, array operations, reset/reconcile, stale validation, schema transforms, in-flight submission, reserved names and accessible controls. | 1.4 |
| A-21–A-25 | Concurrent requests, stream disposal, delayed hydration, payload safety and separately verified RSC boundaries. | 1.6 |
| A-26–A-27 | Native process failure/restart/fallback policy, generation isolation, TS/CSS HMR and service identity. Extend for compute HMR later. | 1.0 + 1.7–1.8, 2.6, 3.3 |
| A-28–A-36 | Unused and transitively dead calls, live and escaped service members, dynamic access, public libraries, native helpers, consolidated output and two-pass consistency. | 2.0, 2.2 |
| A-37–A-39 | ABI precision, initialization and buffer ownership, staged native HMR. | 2.1, 2.3, 2.6 |
| A-40–A-43 | Disabled compute isolation, Go adapter conformance, clean packaged consumer and reproducible performance. A-42/A-43 apply in each relevant phase. | 1.0/1.9, 2.7, 3.4 |
| A-44–A-51 | Nonmutating formatting, independent lint/type failure, object/interface compatibility, complete public-member documentation, parsed docs/examples, rustdoc/Go documentation, generation drift and narrowly scoped exceptions. | Every applicable iteration starting at 1.0 |
| A-52–A-53 | Fumadocs site operation and API coverage beyond object tables, including re-exports, overloads, generic and callable APIs. | 1.0 onward |
| ROUTE-01–ROUTE-25, A-54–A-80 | Common explicit/file model, typed IDs/codecs/navigation, protected server data, retained drafts, history/cancellation, lazy/outlet parity, integration and performance. | 1.R0–1.R6 |
| LSP-01–LSP-20, A-81–A-96 | Native editor analysis, lifecycle and isolation, unsaved versions, contextual assistance, safe actions, coexistence, real editor responsiveness and isolated packaging. | 1.L0–1.L4 |

## Baseline and comparison protocol

Use B0 (idiomatic React state) and B1 (optimized React with selective external-store subscriptions) on the same inputs and outputs. Compare explicit Joinbud hooks and compiler mode during foundation. Use J2-OFF, equivalent TS and Rust variants in Phase 2, then Go-off and Go-enabled variants in Phase 3. Record input and output checksums, exact source/base SHA, lockfile hashes, toolchain/browser, OS/CPU/RAM, flags, cache state, concurrency, sample order and raw timings. Separate dev HMR from production runtime. §19 calls for at least 30 paired independent observations for comparative summaries and normally at least 100 for tail-latency claims. A smoke measurement supports a smoke result only.

Freeze workloads across branches. Measure bundle bytes, build/HMR, reactive updates and allocations, DI lookup/disposal, leaf commit/DOM work, invoice form operations, request/stream/hydration and retained memory. Measure router size, navigation/data/guard stages and type generation separately. Include editor indexing, edit-to-diagnostic and completion latency, cancellation and cleanup. Include compute initialization, queueing, copies, transfer, execution and end-to-end latency after enabling each adapter. Use immutable SHAs for local comparisons and annotate unmeasured hosts and variations in the report.

## Review and release gates

1. Record each milestone's actual command, results, toolchain and remaining gaps. Interfaces describe named object contracts, type aliases cover unions and derived types, and public contracts and members have meaningful TSDoc. Docs coverage must detect missing API entries and broken examples.
2. Open a substantive draft Phase 1 PR against main. Record the tested head and immediate parent, then measure `git diff --stat base...head`. Advancing to Phase 2 requires the entire foundation including routing, editor, browser, SSR/RSC and benchmarks.
3. Branch `phase/2-rust-compute` at the proven Phase 1 head. Review its draft against `phase/1-foundation`. Advance after conformance, comparative evidence and foundation regression checks pass.
4. Branch `phase/3-go-compute` at the proven Phase 2 head. Review its draft against `phase/2-rust-compute` and repeat the proof on the final head. Retain the parent and head SHAs for each compare.
5. Stop at draft review. Merging, deployments and package publication require a separate instruction.

## Status

Phase 1 is starting iteration 1.0. Routing, editor, hardening and optional compute are pending. See the milestone record for executed checks.
