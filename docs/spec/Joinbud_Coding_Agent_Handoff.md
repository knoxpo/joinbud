# Joinbud — Coding Agent Handoff

**Date:** 12 December 2026  
**Aligned PRD version:** 1.4; requires the first-party router and native Rust companion language server in Phase 1, with tested VS Code/Zed integration, and retains Fumadocs, formatting, linting and source-documentation gates.  
**Authority:** the accompanying `Joinbud_PRD.md`, its requirement IDs, and the owner's repository instructions.  
**Initial execution scope:** Phase 1, beginning with iteration 1.0. This handoff does not authorize publishing or deploying the product.

## 1. Owner-supplied context

Fill these in when starting implementation; do not invent a repository or inspect unrelated projects to choose one.

| Item | Value |
| --- | --- |
| Repository / local path | To be supplied by the owner. |
| Base branch | Use the owner-specified branch, or inspect the repository's established default. |
| Existing instructions | Read all applicable repository instruction files. |
| Existing UI/example assets | Use the owner-provided paths; placeholder demo data is acceptable until supplied. |
| Initial execution scope | Phase 1: TS runtime and routing, React, native Rust compiler/LSP tooling, Bun + Cargo + Vite, and isolated editor adapters. |
| Framework naming | Joinbud is the working name; registry ownership is unverified. |

The PRD assumes **Vite**, not Yew. The conversation's isolated “Yew” reference conflicts with the explicit React/TypeScript/no-application-WASM direction. Keep React + Vite unless the owner expressly changes that decision. There is no Angular adapter in scope. Angular routing is a design reference for Joinbud's functional TypeScript router. The Fumadocs app uses its separately selected React Router/Vite host; that host is not a fallback engine for Joinbud consumer applications. The pinned RSC fixture remains a separate host compatibility proof, with one browser-history owner and no automatic claim of full Joinbud Router RSC support.

**Editor-only host boundary:** PH-04 permits a thin Zed registration/launch adapter compiled to the host-required WASM target. The Joinbud language server remains a native Rust process; no compiler analysis, framework runtime or compute bridge belongs in that adapter. Isolate `editors/zed` in a separate/excluded Cargo workspace and build it explicitly. Default app/docs builds and root native `cargo build --workspace` must not require a WASM target. Do not describe all Phase 1 tooling as globally WASM-free or silently widen this exception.

## 2. Copyable kickoff instruction

> Implement Joinbud in the repository/path I provide. Read `docs/PRD.md` version 1.4 and the accompanying peer-review record, then inspect the existing project and its instructions. Begin with iteration 1.0 and proceed through the Phase 1 dependency order using small reviewable changes. Use Bun workspaces for TypeScript packages, Cargo workspaces for native Rust compiler/CLI tooling, React for UI and Vite for integration. Keep application runtime logic, including the first-party router, in TypeScript. Phase 1 applications, docs, compiler analysis and native LSP must contain no WASM implementation or fallback, Rust application-compute runtime or Go dependency. PH-04 permits only the isolated Zed host adapter described below; it does not permit a WASM analyzer or application loader.
>
> Include PRD section 8A, ROUTE-01–ROUTE-25 and routing track 1.R0–1.R6 in the Phase 1 backlog and release gates. Implement explicit route definitions, lazy child routes/components, hierarchical DI, functional guards/resolvers, primary/named outlets, typed navigation, query codecs, wildcard/error handling, cancellation, server navigation/data handling, SSR and hydration. Remove the exploratory public `kind` field. Route IDs identify declarations; composed paths determine path parameters. Generate per-application IntelliSense contracts while preserving browser lazy imports. Use `abortSignal` for navigation cancellation and distinguish current-route leave contexts from candidate-route enter/resolver contexts. Ordinary ID navigation does not require an explicit owner. The bounded file-authoring module is delivered in 1.R5 and is optional for consumers; it generates the same route model. Do not add a competing React Router/Next.js fallback engine.
>
> Implement PRD section 18.3, LSP-01–LSP-20 and editor track 1.L0–1.L4 in Phase 1. Ship a native Rust companion LSP through `joinbud lsp --stdio`, with verified VS Code and Zed adapters and `joinbud doctor --editor`. Reuse the compiler's versioned framework analysis; preserve the normal TypeScript service, TSX grammar and Biome ownership. Prove unsaved-buffer handling, cancellation, source mapping, generated-contract coherence and provider coexistence. PH-04 allows only Zed's isolated host-mandated adapter WASM; no analysis or application compute moves into it.
>
> Configure pinned Biome formatting/linting, native Rust checks, separate TypeScript checking, and a Fumadocs documentation app with independent TSDoc/API coverage gates from iteration 1.0. Use React Router + Vite for the docs app, build-time API extraction and JavaScript-only highlighting/search; do not require TypeDoc. Prefer interfaces for named object contracts and type aliases for unions/derived expressions; support both forms in consumer models. Document public declarations and members, explain internal invariants, maintain compiling examples, and run the nonmutating quality gate for each iteration. Establish equivalent baseline fixtures and benchmark metadata before optimization. Preserve unrelated work. Treat unsupported compiler patterns as diagnostics, not opportunities to guess. Record actual test results, remaining risks and phase-gate evidence. Do not claim a capability or performance improvement from a stub or an illustrative example. Phase 2 Rust Compute and Phase 3 Go are separate later integrations from immutable accepted checkpoints.

## 3. First implementation work item: iteration 1.0

### Objective

Create a reproducible development workspace and a measured React baseline, plus a minimal functioning native compiler process/CLI integration. Establish the phase boundary, quality gates, routing decisions and editor/LSP contract backlog before dependent implementation. Iteration 1.0 bootstraps the project; it does not claim the complete router exists. Routing and editor contract work begin in 1.R0 and 1.L0 after their bootstrap dependencies; neither complete subsystem is claimed by the scaffold.

### Ordered tasks

1. Inspect git status, instruction files, manifests, lockfiles and existing CI. Report relevant constraints without overwriting current work.
2. Install the reviewed PRD and review record under `docs/`. Create `docs/ARCHITECTURE.md`, `docs/COMPATIBILITY.md`, `docs/CONTRIBUTING.md`, `docs/CODE_DOCUMENTATION.md` and an initial ADR index. Include route URL/outlet grammar, matching/identity, callback ordering, history cancellation, type generation, server protocol and RSC-host boundaries. Add LSP/TS ownership, unsaved-document generations, editor provider arbitration, trust and isolated Zed-adapter decisions.
3. Create/use `phase/1-foundation`, with a short-lived `feat/p1-0-workspace` work branch or the repository's equivalent review flow. Record the initial SHA.
4. Resolve current compatible tool versions from official sources and project constraints. Pin Bun, Rust, TypeScript, React, Vite, Biome, Fumadocs/MDX/UI, TSDoc/API extraction, test tools, scoped supplemental checkers and native dependencies; commit lockfiles. Record tested editor, LSP-client, TS-service and Zed extension-API versions during 1.L0. Validate tool-host compatibility, including Node if selected docs tooling requires it, and record the supported format inventory. Do not select versions just because a prior chat mentioned them.
5. Configure Bun workspaces and a Cargo workspace. Start only the packages needed for iteration 1.0; do not publish a directory of empty APIs.
6. Build a minimal Rust CLI/compiler executable and a versioned framed protocol. Exercise a real transform/analyze request, response IDs, errors and clean shutdown through a thin TS adapter.
7. Use a persistent native subprocess as the initial transport. Do not require a native addon before the protocol works. No WASI/WASM fallback is permitted.
8. Add a minimal React/Vite app with baseline state interactions and an SSR-compatible test shape. The first app must work without Joinbud runtime stubs masquerading as implemented state features.
9. Add root task commands for build, typecheck, lint, format, format:check, docs:dev, docs:generate, docs:check, docs:build, examples:check, quality, TS tests, Rust tests, browser tests, benchmark harness and phase validation. Schedule `routes:generate`, `routes:check`, `test:router`, `test:lsp`, `test:editors`, `bench:editor` and `build:editor-adapters` with their first real implementation; do not install success-returning placeholder commands. Follow PRD section 5.7 and propagate failures. Set up Biome/editor configuration, native checks, a private Fumadocs React Router/Vite app at `apps/docs`, and build-time API generation/coverage under `scripts/docs`. Validate the initial full-symbol conformance fixture, standard TSDoc tag mapping and maintained examples. Prove representative bad formatting, lint, types, missing member docs and broken examples fail their gates without CI modifying tracked source. Select and test the docs delivery mode, JavaScript highlighter and search; do not assume scaffolded defaults meet the phase boundary.
10. Create a package-consumer fixture that will later verify ESM exports and declaration resolution independently of workspace source aliases.
11. Add phase scanning for application/docs/compiler/native-LSP WASM/Go artifacts and fallbacks. Under PH-04, inventory only the explicit Zed host-adapter artifact separately and reject leakage into ordinary builds/packages. Never exempt all editor/devtool outputs. Record what is scanned, not simply “grep found none.”
12. Establish baseline scenarios, dataset/interaction checksums and benchmark result schema. Run the initial baseline and retain raw data and machine/toolchain metadata. Add router-disabled isolation and equivalent navigation workloads to the routing-track benchmark plan.
13. Map all ROUTE-01–ROUTE-25 requirements and A-54–A-80 acceptance cases to track 1.R0–1.R6. Begin with the routing contract and fixture definitions; do not defer mandatory routing to the compute phases. Record how the existing 1.6 RSC fixture and the 1.R4 router SSR/data protocol will be tested as distinct claims.
14. Map LSP-01–LSP-20 and A-81–A-96 to 1.L0–1.L4. Establish native analysis reuse, editor-host fixtures, generated-contract freshness and the adapter isolation gate. Start with protocol/host proofs; do not defer the general language server to Phase 2.
15. Obtain independent review of this actual change. Address blocking findings and create the immutable baseline checkpoint when the repository's review workflow permits.

### Done evidence

- Locked install and clean build succeed on the documented initial platform(s).
- Native CLI/process protocol runs, rejects an invalid protocol, handles errors and shuts down cleanly.
- React/Vite baseline renders and its browser interaction fixture passes.
- Type checking runs separately from transpilation.
- Biome configuration enforces the documented formatting and interface/import conventions; local writes are explicit, and CI uses nonmutating checks.
- Initial public exports and members are documented; Fumadocs build/preview, independent TSDoc/API-model coverage, native docs and example checks run. Applicable A-44–A-53 fixtures demonstrate failure detection, full-symbol coverage and scoped exceptions.
- The docs site has usable navigation/search and generated API routes. Its selected static/SSR mode works on direct navigation; docs browser output contains neither WASM nor source/compiler extraction code. Docs UI/tool dependencies stay outside consumer runtime packages.
- Default application/docs/compiler/native-LSP paths require or emit no WASM/Go/compute path. Any separately built Zed host adapter obeys PH-04 and has explicit provenance/isolation evidence.
- Benchmark metadata includes SHA, scenario checksum, dependency hashes, tool versions and hardware; values come from the actual run.
- Routing ADRs, acceptance backlog and equivalent baseline scenarios are assigned to the explicit routing track; incomplete router tooling is reported as incomplete.
- The LSP contract, host capability matrix and A-81–A-96 backlog are assigned; an unimplemented editor feature is not presented as supported.
- CI and instructions allow a second developer/agent to reproduce the result.

## 4. What comes next

| Order | Iteration | Main dependency |
| --- | --- | --- |
| 1 | 1.1 Signals and lifecycle | Reproducible workspace and test harness. |
| 2 | 1.2 Functional DI | Shared activation/disposal contract. |
| 3 | 1.3 Explicit React adapter | Correct core + DI; render/commit ownership ADR. |
| 4 | 1.4 Recursive forms and validation | Stable node/reactivity ownership. |
| 5 | 1.5 Resources, stores and adapters | Proven cancellation/scope contracts. |
| 6 | 1.6 SSR/hydration/RSC fixture | Correct snapshots, forms and resources; one pinned host, with its integration scope stated. |
| 7 | 1.7 Rust transforms + Vite | Validated runtime APIs and syntax subset. |
| 8 | 1.8 CLI/HMR/tooling completion | Integrated features ready for consumer fixtures. |
| 9 | 1.9 Phase 1 hardening | All foundation, 1.R0–1.R6 routing and 1.L0–1.L4 editor evidence, including applicable A-01–A-96. |

The existing iteration IDs remain stable. The following routing track is additional Phase 1 work, not a replacement for forms, resources, SSR or compiler requirements.

| Routing iteration | Work and required evidence | Dependencies |
| --- | --- | --- |
| **1.R0 Contract and fixtures** | Settle the route/URL/outlet model, ID uniqueness, callback contexts/order, query codecs, error outcomes, server protocol and generation contracts. Define acceptance fixtures and baseline workloads. | 1.0. |
| **1.R1 Headless routing** | Implement matching, full-path parameter composition, URL construction, redirects, history, immutable navigation state and the typed-target core. Prove wildcard and malformed/unknown target distinctions. | 1.R0, 1.1. |
| **1.R2 DI navigation pipeline** | Add provisional/current ownership, functional guards/resolvers, cancellation, revalidation and stale-result protection. Validate redirect, denial, supersession and cleanup outcomes. | 1.R1, 1.2, 1.5. |
| **1.R3 React outlets and forms** | Implement primary/named outlets, owner identity, lazy components/routes, route hooks/links, scope reuse, dirty-form confirmation and React commit ownership. | 1.R2, 1.3, 1.4. |
| **1.R4 Router server integration** | Implement initial SSR and client-navigation data requests, server-only guards/resolvers, redirects/statuses, request isolation and outlet/state hydration. | 1.R3, 1.6. |
| **1.R5 Route tooling** | Implement Rust route-graph analysis, app-bound type generation, bounded optional-to-consume file authoring, diagnostics and coherent route HMR. Ship `joinbud routes generate/check/inspect` and the corresponding root tasks. | 1.R0, 1.R1, 1.7; may run alongside 1.R2–1.R4. |
| **1.R6 Integrated routing release gate** | Exercise A-54–A-80, browser/SSR/history/outlet races, fresh consumer installation, type/IntelliSense fixtures, documentation and equivalent benchmarks. Resolve blocking review findings. | 1.R1–1.R5, 1.8. |

The editor track is also a required Phase 1 deliverable; application consumers may still use Joinbud without installing an editor extension.

| Editor iteration | Work and required evidence | Dependencies |
| --- | --- | --- |
| **1.L0 Contracts and host prototypes** | Define LSP/TS/Biome ownership, document/generation contracts, capability negotiation, host provider behavior, trust, installation and PH-04 isolation. Prove initial native-server launch in both editors. | 1.0; coordinate route contracts with 1.R0. |
| **1.L1 Native protocol and document analysis** | Implement native server lifecycle, shared analysis, incremental unsaved documents, source positions, cancellation, workspace isolation and bounded caches. | 1.L0 and the shared compiler-analysis contract; may precede complete 1.7 transforms. |
| **1.L2 Joinbud language features** | Add bounded framework diagnostics, completion/hover, source navigation/references and safe actions/refactors. Prove typed-generation freshness and CLI/editor rule agreement. | 1.L1, 1.2–1.5, 1.R5. |
| **1.L3 Editor adapters and distribution** | Package VS Code and Zed adapters, verified native binaries, configuration/doctor guidance and capability-specific coexistence. | 1.L1; may parallel 1.L2, but final feature evidence requires 1.L2. |
| **1.L4 Editor release evidence** | Exercise A-81–A-96, host/protocol fixtures, installation, restart/memory/latency, documentation and isolation. | 1.L2, 1.L3, 1.8, 1.R5. |

Iteration 1.9 requires the accepted routing and editor tracks as well as the existing foundation track. Preparation for compiler work can proceed in parallel after protocol setup; it cannot certify transformations before their target runtime behavior is defined. Likewise, 1.R1 may prove a bounded typed-target core before complete app-bound generation arrives in 1.R5, but full IntelliSense is not complete until the generation fixtures pass. A single accepted iteration may produce several focused pull requests.

## 5. Technical guardrails

### Formatting, linting and documentation

- Follow PRD QUAL-01–QUAL-08 and DOC-01–DOC-07 from the first iteration. Extraction/check tools are build dependencies; Fumadocs UI/router/search dependencies belong only to the private docs app.
- Prefer interfaces for named object models and public contracts. Retain aliases for unions, tuples and derived types; do not reject equivalent supported consumer interfaces or aliases.
- Use the pinned Biome version and shared root configuration for its verified supported web formats. Native Rust uses rustfmt/Clippy/rustdoc; Go tooling begins only in Phase 3. Do not introduce overlapping formatters for the same files or assume Biome replaces the TS checker.
- Public interfaces, members, callable signatures and exported APIs require meaningful TSDoc. Describe relevant units, defaults, ownership, tracking, errors, cancellation and SSR limits. Document internal reasons and invariants; do not narrate every line or satisfy a comment-percentage quota.
- Use Fumadocs for MDX guides and API-reference presentation. Build interface tables through the supported TypeScript integration, and supplement it with a bounded semantic exporter for functions, overloads, callable interfaces and re-exports. Compare generated records/pages to each package's real public symbols; do not mistake a type table or successful site build for complete coverage.
- Keep TSDoc comments and check their tags, inheritance, links and examples separately. Preserve standard `@remarks` meaning and prevent `@internal` or presentation filters from hiding undocumented public API. Safely serialize code/comments into generated MDX. TypeDoc is not a required package or plugin.
- Choose the verified JavaScript Shiki engine and JavaScript search path; generate source/type data at build time. Do not import a filesystem-dependent auto-table generator into a browser component or let docs-only UI/compiler tools leak into Joinbud consumer bundles.
- Keep comments, guides, examples, declarations and behavior aligned in the same change. Preserve public documentation in shipped declarations. For later bridges, regenerate docs from native sources and contract metadata; never patch generated comments by hand.
- CI runs checks without tracked-source changes; normal local formatting does not apply unsafe fixes. Scope and explain suppressions for deliberate DCE/parser/negative-type fixtures, and retain generated public API documentation coverage.
- Review documentation clarity alongside code correctness. A feature with missing contract documentation or failing required quality checks remains incomplete.

### React and services

- Service descriptors are pure and lazy. Construction during render does not activate timers, subscriptions, requests or sockets.
- Use replay-safe deactivate/reactivate operations and explicit ownership generations; no public final-unmount flag is assumed. Stage newly resolved lazy services even inside an active ancestor; abandoned renders leave no active resources.
- Use explicit `useInject`, `useSignal`, and `useSignalValue` as the no-compiler baseline.
- Automatic APIs must preserve Hook order and current-prop semantics. Raw `signal()` in a component body does not persist by itself.
- Use public React APIs; do not patch Fiber or directly invoke component functions inside wrappers.
- Stable Context carries the injector. Signal subscriptions carry state changes.

### First-party routing

- Implement PRD section 8A and ROUTE-01–ROUTE-25 in Phase 1. `@joinbud/router` owns the TypeScript runtime contract; `@joinbud/react/router` is a dedicated optional React export. `@joinbud/router/server` integrates with `@joinbud/ssr` only through server entry points. Core signals/DI/forms imports must not pull in router code, listeners or server handlers.
- Explicit route definitions are the primary API. A route's `id` is a stable symbolic declaration name; dots do not imply ancestry. Compose parameter names from actual parent/child paths, including lazy mounts. Diagnose duplicate IDs and ambiguous definitions. Do not require the abandoned public `kind` field.
- Preserve `loadChildren` and `loadComponent` as distinct lazy boundaries. Reading lazy files for static analysis does not justify eagerly importing their page/provider implementations into the initial browser bundle. A guard can prevent an import only when its own dependencies are available before that import.
- Generate per-application route maps, correlated ID/parameter/query target types and app-bound guard/resolver types. Do not use an unscoped global registry, an `any` fallback, or independent ID and parameter unions that lose their relationship. Avoid cycles where the generated map needs guard implementations that themselves need the map. Unsupported dynamic declarations require a bounded explicit contract or a clear diagnostic.
- Query codecs define URL parsing and serialization, typed navigation inputs, parsed outputs, defaults, repeated keys and invalid/unknown-key behavior. Standard Schema/Zod may validate data; they do not supply an implicit query encoding. Path values remain strings unless a declared codec converts them. Direct URLs still need runtime validation.
- `routes:generate` writes deterministic contract outputs; `routes:check` validates source/output coherence without modifying tracked files. Development watches route/contract changes. The generation phase must complete before claiming fresh editor diagnostics or shipping a runtime manifest. File-based authoring is available in Phase 1 through the bounded 1.R5 module but optional for consumers; both authoring styles feed one router model.
- Guard/resolver contexts are immutable per-attempt snapshots. Enter guards and resolvers use the candidate route and its allowed injector; leave guards use the committed `current` route and current injector. A preliminary `canMatch` knows only parameters discovered so far. Define the declaring-ancestor context for child policies. Never assume a later resolver has already supplied data to an access guard.
- Use platform `abortSignal` for cancellation; it is separate from Joinbud's reactive signals. Propagate it to cooperating operations and reject stale generations even when an operation cannot stop. Route callbacks must not keep an ambient injector across an `await`.
- A leave guard reads the route-owned form/draft and calls an explicitly defined confirmation service through a runtime token/provider. The dialog must settle once, close its own operation on abort and remove listeners. A positive answer does not discard the draft immediately: other checks may still reject the navigation. Disposal/persistence follows accepted navigation and ownership rules. Initial SSR does not show browser confirmation UI.
- Outlet identity includes router root, owning route instance and local name. Infer owner/placement for ordinary unambiguous ID navigation; require explicit owner selection only when actual instance ambiguity or relative multi-outlet work requires it. Shareable outlet state needs a canonical URL representation with reload/back/forward/SSR round-trip tests. Declared static relationships can be checked at build time; conditional React placement also needs runtime diagnostics.
- Keep unmatched URLs, unknown symbolic IDs, resource-not-found results, rejected activation and invalid query values distinct. `**` is a scoped fallback, normally last among siblings; matching must account for remaining child segments. A known guard denial does not silently fall through to a wildcard. True server not-found outcomes need an explicit HTTP status policy.
- Navigation stages provisional work, then publishes a coherent accepted snapshot. Do not mutate the committed page's route state while candidate work is pending. Retained layout scopes remain stable; changed business identities follow the specified scope-key policy. React commit/replay and suspended ownership determine safe activation/finalization. Browser back/forward cancellation needs real history restoration tests.
- Implement the server navigation/data handler, not only initial document SSR. Match and validate targets, create a fresh request scope, enforce server authorization, run server-only operations, and return approved data/redirect/error envelopes. Keep server code out of browser artifacts. Decide status-critical redirects/errors before flushing headers and retain request ownership through actual stream termination.
- In a Phase 1 full-stack browser-navigable graph, recognition callbacks (`canMatch` and custom matchers) must be shared and have dependencies valid in both hosts. Lane-specific access guards remain supported. The server independently recognizes the URL and compares the expected route/outlet plan before critical resolution. A disagreement returns `route-match-conflict`, preserves committed drafts, publishes no alternate branch and does not trigger an automatic same-URL retry. Implement the bounded explicit recovery selected by ADR 16. The client plan is an expectation, never authorization.
- Initial SSR requiring a client-only critical resolver or pre-display entry-guard decision must declare a matching server/client fallback or fail configuration. Hydration uses the same initial snapshot; later client revalidation is a new navigation. Server authorization remains mandatory for protected SSR content.
- Preserve the existing separate RSC host gate. A host-owned RSC fixture must state what it proves; never run two browser-history owners or infer full Joinbud Router RSC compatibility from a service/data boundary test. Fumadocs' React Router host remains a docs concern, not the application's fallback router.
- Route HMR publishes compatible manifest, type and runtime generations together; failures retain a clearly identified last-good generation. Renames/removals, changed query codecs, provider changes and in-flight navigation need explicit migration/remount behavior. Configured lazy routes remain live even if no internal link visits them; Phase 2 compute retention includes their reachable calls.

### Language server and editor integration

- Implement LSP-01–LSP-20 through a native Rust server sharing versioned analysis/rules with the compiler. LSP JSON-RPC framing/capabilities are a separate external protocol from the compiler's private framed requests; stdout carries protocol only, with logs elsewhere. The server must function without a running app or Vite session.
- Retain the host TypeScript service for TS/TSX syntax, types, ordinary symbol completion and rename. Generated declarations remain useful without the Joinbud extension. A TS language-service plugin is not a universally supported LSP and cannot extend the TypeScript grammar or change `tsc`. Any semantic helper uses a pinned supported TS API and explicit generation contract, not an improvised Rust type checker.
- Analyze unsaved buffers with monotonic versions and negotiated position encoding; correctly translate Rust byte offsets, UTF-16 positions, Unicode and CRLF. Reject stale results/edits, synchronize close/reopen and external changes, and isolate applications/tsconfigs and editor sessions in a multi-root workspace. Cancel obsolete requests and bound caches/restarts.
- Keep generated-contract and host-TS state coherent. The baseline uses the last successful generated contract for app-bound typed completions; unsaved structural analysis must visibly report pending contract changes until save/typegen. A private semantic sidecar alone does not update the editor's TS program. Stronger unsaved cross-file typing requires a proven host virtual-declaration integration. Do not write unsaved source or generated files on every keystroke.
- Framework diagnostics use shared rule IDs and source spans, with related locations and actionable documentation. Compare CLI/editor results using the same source/configuration generation. Limit conclusions to the supported static subset; unknown dynamic providers/paths do not become fabricated errors. Keep TS and Biome diagnostics distinguishable and avoid republishing their findings as Joinbud errors.
- Provide useful bounded framework completion, hover, definition/reference navigation and explicit code actions. Map generated metadata back to source. Route-ID refactoring must preview source-mapped, version-checked edits and disclose unsupported dynamic/external references; ordinary TS symbol rename remains the TS service's responsibility. Never edit generated declarations as the authoritative fix.
- Preserve normal TSX syntax coloring. Semantic tokens add classifications only through a tested host/provider policy; a sparse Joinbud provider must not replace TypeScript's complete coloring. Do not assume multiple completion, rename, formatting or semantic-token providers merge. Biome remains the formatting/import-organization owner; test editor defaults and disable competing format-on-save behavior explicitly.
- VS Code uses a thin client adapter; Zed requires actual server registration through its extension adapter. Do not claim an arbitrary unregistered server can be enabled only by naming it in settings. Reuse existing TypeScript/TSX language associations. PH-04 isolates Zed's host adapter from the native analyzer and consumer packages; the current upstream target is `wasm32-wasip2`, but pin and verify the supported host/API combination.
- Honor workspace trust and explicit installation policy. Opening a project must not execute app configuration, providers, guards, build scripts or arbitrary commands merely to inspect them; do not silently install Rust targets/toolchains. Use verified native binaries or an explicit documented source build. Request capabilities only when implemented, protect logs/hover payloads, and keep editor artifacts out of application assets.
- Test actual VS Code and Zed versions, not just protocol traces. Record unsupported capabilities and OS/architecture/remote-host limits honestly. macOS ARM64 is a useful initial fixture; it does not certify all hosts. Fumadocs must cover setup, troubleshooting, capability ownership and freshness behavior. Phase 2/3 extend metadata/source navigation for Rust/Go compute; general native-language analysis remains with the corresponding established language tooling.

### Forms and SSR

- Arrays have stable node identity independent of index; move/swap preserve metadata, remove disposes it.
- Standard Schema supplies validation, not universal field-shape introspection. Explicit item factories handle empty arrays, nullable groups and atomic array values.
- Async validation results are tied to value/schema/structure revisions; old index paths must never attach errors to a different row.
- Preserve editable input separately from parsed submission output.
- Snapshot validation/submission revisions are coherent; a late save cannot mark later edits pristine.
- SSR owns a fresh request scope through stream finish/abort. Hydration uses the same immutable initial snapshot even if live state changes before a delayed boundary hydrates.

### Compiler and later compute

- No source-name heuristics, blanket pure annotations or global `sideEffects: false` assumptions for arbitrary application code.
- Preserve runtime DI overrides, side effects, dynamic calls and escaping service objects. Explain conservative retention.
- In Phase 2, compute roots come from retained TS behavior, including removal of uncalled wrappers—not merely imports.
- Generate one application-level native entry per compatible language/target/configuration. Source files do not become separate WASM modules by default.
- Generated declarations and runtime codecs share a versioned contract. Bigint/ranges/ownership/errors are checked at runtime.
- HMR publishes complete generations. Recompute pure queries only under policy; do not replay externally mutating business operations.
- In Phases 2/3, a TS edit that adds a newly required native export or changes ABI/target can trigger native codegen/relink. The no-native-rebuild guarantee applies to unrelated TS/CSS edits with an unchanged satisfied compute closure.

## 6. Branch and benchmark workflow

Create Phase 2 from the accepted Phase 1 checkpoint and Phase 3 from the accepted Phase 2 checkpoint. Keep immutable `bench/...` tags and exact commit hashes. Use separate worktrees for comparisons; do not reset the owner's current checkout.

Keep the provisional core size budget scoped to signals + DI + the explicit React adapter; it excludes the optional router. Measure router bytes and navigation costs separately. A router-disabled consumer fixture must show no router runtime/listener/server-handler dependency. Router comparisons must use equivalent routes, guards, resolver waits, data latency, named-outlet behavior and output. Report matching, guard/data/import/commit latency, initial/lazy bytes, route-generation cost, cancelled-work cleanup and retained scope memory; a baseline that skips required work is not comparable.

Measure editor overhead separately from application performance: cold startup/indexing, warm diagnostics/completion, cancellation, memory and generated-contract latency with fixed projects and keystroke traces. Include existing TS tooling alone versus TS plus Joinbud, and inspect aggregate process costs. Establish measured budgets in 1.L0/1.L4; neither a Rust implementation nor LSP support proves a speedup.

Each benchmark report must identify:

- Frozen scenario version, seed, checksum and expected output.
- Commit/tag and lockfile hashes.
- Compiler, runtime, browser, OS and hardware versions.
- Build/optimization flags, feature toggles, concurrency and cache state.
- Raw samples, median, p95 and measurement variability.
- Correctness result and equivalent work performed by each candidate.
- Regression findings as well as improvements.

Keep a compute-disabled control in Phases 2 and 3. A TS-only app must not gain a hidden WASM loader, Go runtime, worker or additional native download. Compare native computation end to end, including transfer and startup, rather than only timing the Rust/Go kernel.

## 7. Per-iteration completion report

```md
# Iteration <id>: <title>

## Outcome
Implemented behaviors and corresponding PRD requirement IDs.

## Evidence
- Commands run and actual outcomes.
- Browser/SSR/lifecycle fixtures exercised.
- When routing is affected: route/typegen generation, guard/resolver outcomes, outlet/history/deep-link behavior, server data/HTTP results and relevant A-54–A-80 evidence.
- When editor tooling is affected: protocol replay, unsaved-buffer/generation behavior, VS Code/Zed capability fixtures, provider coexistence, source mapping, adapter isolation and applicable A-81–A-96 evidence.
- Consumer/package compatibility checked.
- Formatting/lint/type/docs/example gate results and any reviewed scoped exceptions.
- Public API/member documentation and generated-reference changes; relevant internal invariants.
- Benchmark metadata and report path, or reason not applicable.

## Review
Reviewer, actual reviewed commit, findings and resolutions.

## Limitations
Unsupported syntax/platforms and remaining proof-of-concept gates.

## Next dependency
Next bounded work item and prerequisites.
```

Do not mark a phase done while blocking review findings remain. Do not publish or deploy simply to demonstrate progress. Once a repository is supplied, the workspace/bootstrap work above is concrete enough to begin. Resolve the recorded routing ADRs before their dependent code, implement the explicit Phase 1 routing and editor tracks, and preserve the agreed runtime/build split without introducing later-phase dependencies.
