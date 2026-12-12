# Joinbud — Product Requirements and Engineering Specification

**Version:** 1.4 · **Date:** 12 December 2026 · **Status:** implementation specification, subject to the acceptance gates below.  
**Requested deliverable:** a self-contained Markdown PRD that a coding agent can use to plan and implement the platform.  
**Product name:** Joinbud, adopted as the working name in this conversation. Package, domain and trademark ownership are not established by this document.  
**Implementation status:** no Joinbud repository, implementation, benchmark results, or production compatibility certification is being claimed.  
**Review record:** see the companion `Joinbud_Peer_Review.md` for independent reviews, corrections and remaining implementation risks.

**Revision 1.1:** makes Biome formatting/linting, interface conventions, source documentation, generated API references and quality gates explicit from iteration 1.0. The TypeScript/React/Rust foundation, later Rust Compute and final Go phase retain their existing boundaries. See sections 5.4–5.7 and acceptance cases A-44–A-51.

**Revision 1.2:** adopts Fumadocs for the documentation application and API-reference presentation, replacing the TypeDoc requirement. TSDoc-compatible source comments, public API coverage, example checks and Biome remain required. The Fumadocs pipeline and its isolation/coverage gates are specified in DOC-03, DOC-07 and A-52–A-53.

**Revision 1.3:** confirms first-party Joinbud application routing as required Phase 1 scope. Adds explicit and lazy route trees, stable route IDs, generated typed navigation, query codecs, functional DI guards/resolvers, primary/named outlets, cancellation, route-owned forms, browser history, server navigation/data requests and hydration. The public API has no `kind` discriminator; ordinary ID navigation does not require `owner`; callback cancellation is named `abortSignal`. Section 8A preserves the numbering of existing sections. Iterations 1.R0–1.R6 and acceptance cases A-54–A-80 make the new scope independently reviewable. The Fumadocs application's React Router host remains a separate documentation-tooling choice, not the consumer routing engine.

**Revision 1.4:** makes a native Rust companion language server and tested VS Code/Zed adapters required Phase 1 deliverables. Section 18.3 defines LSP-01–LSP-20, TypeScript/Biome feature ownership, unsaved-document and generated-contract coherence, safe navigation/refactors, highlighting limits and editor lifecycle. Iterations 1.L0–1.L4 and A-81–A-96 supply implementation and release evidence. PH-04 expressly permits only Zed's thin host-required WASM registration/launch adapter in an isolated editor build; application/docs/runtime/compiler/native-LSP analysis remain free of WASM, and Rust/Go application compute remains in Phases 2/3.

## Contents

- [1. Executive definition](#1-executive-definition)
- [2. Decisions, assumptions and precedence](#2-decisions-assumptions-and-precedence)
- [3. Scope and three release phases](#3-scope-and-three-release-phases)
- [4. Architecture and ownership](#4-architecture-and-ownership)
- [5. Workspaces, packages and distribution](#5-workspaces-packages-and-distribution)
- [6. Functional dependency injection](#6-functional-dependency-injection)
- [7. Signals, composition and observability](#7-signals-composition-and-observability)
- [8. React integration and rendering](#8-react-integration-and-rendering)
- [8A. First-party routing, typed navigation and outlets](#8a-first-party-routing-typed-navigation-and-outlets)
- [9. Resources, stores and interoperability](#9-resources-stores-and-interoperability)
- [10. Recursive Signal Forms](#10-recursive-signal-forms)
- [11. Validation, submission and field adapters](#11-validation-submission-and-field-adapters)
- [12. SSR, streaming, hydration and RSC](#12-ssr-streaming-hydration-and-rsc)
- [13. Rust compiler and Vite integration](#13-rust-compiler-and-vite-integration)
- [14. Reachability and cross-language elimination](#14-reachability-and-cross-language-elimination)
- [15. Development workflow and hot replacement](#15-development-workflow-and-hot-replacement)
- [16. Phase 2: Rust Compute](#16-phase-2-rust-compute)
- [17. Phase 3: Go Compute](#17-phase-3-go-compute)
- [18. CLI, diagnostics and developer tools](#18-cli-diagnostics-and-developer-tools)
- [19. Performance and benchmark protocol](#19-performance-and-benchmark-protocol)
- [20. Branches, iterations and release gates](#20-branches-iterations-and-release-gates)
- [21. Acceptance suite](#21-acceptance-suite)
- [22. Reliability, security and compatibility](#22-reliability-security-and-compatibility)
- [23. Risks and decision records](#23-risks-and-decision-records)
- [24. Coding-agent execution contract](#24-coding-agent-execution-contract)
- [25. Requirement traceability](#25-requirement-traceability)
- [26. Primary references](#26-primary-references)

## 1. Executive definition

Joinbud is a modular application foundation for **React and TypeScript**, with a **Rust implementation of its build-time compiler and developer tooling**. It supplies class-free hierarchical dependency injection, signal-driven state, recursive forms, asynchronous resources, first-party application routing, and compatible server rendering. Its router coordinates typed routes, functional guards/resolvers, lazy children/components and primary/named outlets with the same DI and lifecycle contracts. An optional later layer lets developers implement selected computations in Rust, then Go, behind generated TypeScript interfaces.

The product has three deliberately separated release phases:

1. **Phase 1 — TypeScript runtime + React + native Rust build tools.** Bun and Cargo workspaces; DI, signals, forms, resources, React integration, first-party routing with server navigation/data support, SSR/hydration, compiler, CLI, Vite integration, a native Joinbud language server with VS Code/Zed integrations, and baseline benchmarks. **No application/runtime/compiler WASM and no developer-authored Rust/Go runtime computation.** PH-04 isolates the narrow Zed editor-adapter exception.
2. **Phase 2 — Optional Rust Compute.** Generated TypeScript contracts, application-level reachability analysis, consolidated Rust WASM, background execution, state transfer, and controlled hot replacement. Server-native execution is a separate compatibility-gated increment within this phase.
3. **Phase 3 — Optional Go Compute.** Reuse the compute contract and tooling architecture; add Go-specific analysis, compilation, serialization, runtime initialization and replacement. Go must not become a requirement for earlier phases.

### 1.1 Intended users and jobs

| User | Job Joinbud must support |
| --- | --- |
| React application developer | Share state and business services without bespoke Context wiring for each service. |
| Developer familiar with Angular | Use hierarchical DI, signals, derived state and structured forms while retaining React and JSX. |
| Enterprise application team | Build nested invoice editors, business onboarding, ERP forms, tables and dashboards with isolated feature state. |
| Application architect | Adopt selected packages, inspect lifetime boundaries, measure overhead and preserve SSR correctness. |
| Performance engineer | Compare equivalent implementations with reproducible artifacts, profiles and retained-code reports. |
| Rust developer, Phase 2 | Export a supported function contract once and call it from TS/TSX without manually maintaining bindings. |
| Go developer, Phase 3 | Use the same logical compute contract with an explicitly selected Go execution adapter. |
| Coding agent | Implement bounded work items with dependencies, tests, non-goals and measurable completion criteria. |

### 1.2 Product outcomes

- A service is a lazy descriptor and a closure, with private state and a typed returned interface; no application classes, constructors, decorators or reflection metadata are required.
- Components subscribe to the state they read. Resolving a service alone does not subscribe to every field of that service.
- Complex forms support groups inside arrays, arrays inside groups, arrays of arrays, atomic array values, records and reusable subforms.
- Browser and server initial output agree; requests do not share mutable user state.

- Route declarations compose across lazy feature files. IDs remain distinct from URL paths; generated per-application contracts provide navigation and callback IntelliSense.

- A native language server exposes the compiler's supported framework knowledge while editing. It complements existing TypeScript/TSX and Biome support, with tested VS Code/Zed behavior, versioned unsaved buffers and explicit generated-contract freshness.
- Route guards, resolvers, named outlets and dirty forms participate in one owned navigation lifecycle; direct URLs, refresh and back/forward reconstruct coherent route state.
- Native tooling improves the development pipeline where measurements justify it. Rust is not assumed to make browser JavaScript faster merely by compiling it.
- In Phase 2+, the final native export set follows **retained application behavior**, including dead TypeScript callers, rather than a list of source imports.
- The default production output is **one application-level WASM asset per used compute language and compatible target/configuration**, containing reachable exports and necessary native support code. No per-function or automatic per-domain distribution.

### 1.3 Non-goals

Joinbud does not replace React's reconciler, implement Angular, introduce an Angular adapter, replace Vite's general bundler, implement a TypeScript type checker, or implement React's server-component wire protocol. Phase 1 does not execute Rust in the browser. It does not introduce Yew as a second UI renderer. Optional compute does not promise transparent interoperability for every Rust or Go type, native dependency, or runtime capability.

There is no guaranteed speedup, globally smallest bundle, exact single render per update, arbitrary closure hot swapping, or perfect elimination of all theoretically unreachable JavaScript. These claims require either restrictions or evidence; this PRD specifies both.

First-party routing means Joinbud owns its TypeScript routing semantics. It does not mean a Rust browser router, drop-in Angular Router compatibility, a port of Next.js App Router, or automatic RSC/Flight support. Do not install React Router as a hidden consumer fallback or run competing history owners. The independently hosted Fumadocs application may use its documented React Router integration.

The language server does not add a new TypeScript syntax, replace the TypeScript checker, impose a second formatter or guarantee identical optional feature support across editors. Native LSP/CLI use is independent of the Zed adapter. Browser-only editor execution, universal cross-language rename and automatic composition of semantic-token providers are not Phase 1 promises.

## 2. Decisions, assumptions and precedence

### 2.1 Normative language

**MUST** indicates a required correctness or release condition. **SHOULD** is the default implementation direction; a departure requires a recorded technical reason and a test. **MAY** indicates optional scope. All `@joinbud/*`, CLI commands and custom APIs in this document are **proposed Joinbud contracts to implement**, not existing public packages.

Priority: the user's latest explicit decisions, then this document's normative requirements, then examples. Examples are contract illustrations rather than independently tested implementations. An agent must resolve contradictions in an ADR before changing semantics; it must not silently weaken a release gate.

### 2.2 Decision register

| ID | Decision | Status |
| --- | --- | --- |
| D-01 | Working brand and package scope are Joinbud / `@joinbud`. | User accepted working name; ownership not checked here. |
| D-02 | Application runtime is TypeScript emitted as JavaScript; UI renderer is React. | Confirmed. |
| D-03 | Compiler analysis, Joinbud transforms and native CLI are Rust. | Confirmed. |
| D-04 | Bun workspaces orchestrate TS packages; Cargo workspace manages Rust crates; Vite integrates development/builds. | Confirmed. |
| D-05 | Phase 1 apps/docs, runtime, compiler and native language-server analysis include no WASM dependency/fallback, compute bridge or Go toolchain. PH-04 permits only the isolated Zed host adapter. | Phase boundary retained with the explicit v1.4 editor-host clarification. |
| D-06 | Phase 2 adds Rust Compute and its runtime bridge; Phase 3 adds Go. | Confirmed. |
| D-07 | Functional service factories and runtime tokens replace class/decorator DI. | Confirmed. |
| D-08 | Runtime dependency tracking remains necessary; static analysis does not replace it. | Technical requirement. |
| D-09 | One consolidated production artifact per compute language/target is the default; source layout does not define binary layout. | Confirmed. |
| D-10 | Reachability includes dead TS functions, services and branches; member elimination is required only for a documented provable subset. | User requirement with correctness qualification. |
| D-11 | SSR, hydration, Strict Mode and abandoned-render semantics are Phase 1 design and test requirements. | Confirmed architectural necessity. |
| D-12 | Standard Schema is the validation interface; Zod is a tested example dependency, not mandatory in the runtime. | Confirmed. |
| D-13 | Phase branches and immutable benchmark tags preserve comparable history. | Confirmed. |
| D-14 | Native compiler subprocess is the portable Phase 1 bridge. Node-API acceleration is optional after testing. | Review correction. |
| D-15 | Exact supported tool versions are pinned by Phase 1 iteration 1.0, not invented in this planning document. | Implementation gate. |
| D-16 | Prefer interfaces for named object models/contracts; retain aliases for unions, tuples and derived type expressions. Supported consumer models may use either syntax. | User-aligned convention; section 5.4. |
| D-17 | Biome is the default formatter/linter for supported web-source files. Rust and later Go use their native tooling; full TS checking is separate. | User requirement; sections 5.4 and 5.7. |
| D-18 | Public interfaces, members and APIs require meaningful source documentation, generated reference docs and checked examples in the same iteration as their implementation. | User requirement; sections 5.5–5.7. |
| D-19 | Fumadocs is the documentation platform, with MDX guides and checked generated API pages; TypeDoc is not a required generator or plugin. | User preference adopted in revision 1.2; DOC-03 and DOC-07. |
| D-20 | First-party Joinbud routing is a required Phase 1 subsystem: TypeScript runtime, React bindings, Rust build tooling; no third-party application-router fallback. | User confirmed in revision 1.3. |
| D-21 | Explicit root/lazy route definitions are the initial semantic model; optional file-convention authoring generates the same model. No public `kind` flag. | User-confirmed refinement; ROUTE-03 and ROUTE-24. |
| D-22 | Stable route IDs are separate from paths; full composed paths determine inherited parameters. Query codecs define separate navigation-input and parsed-output contracts. | User-confirmed refinement; section 8A. |
| D-23 | Per-application generated route maps preserve ID/parameter/query correlation and supply editor/callback types without eagerly importing lazy implementations. | Required Phase 1 capability. |
| D-24 | Functional guards/resolvers use stage-specific snapshots and DI ownership; leave guards use current state and `abortSignal` is platform cancellation. | User-confirmed clarification. |
| D-25 | Named outlets are scoped by router root, owning route instance and local name; shareable state is reconstructable from a canonical URL tree. | Required; exact syntax and round-trip ADR precedes implementation in 1.R0. |
| D-26 | Custom server navigation/data handling and SSR/hydration are required routing work; the existing pinned RSC fixture is a separate compatibility claim. | Required Phase 1 integration; one history owner per root. |
| D-27 | Native Rust Joinbud language server plus tested VS Code/Zed adapters are required in Phase 1, sharing framework analysis with the compiler. | User's editor/LSP requirement adopted in v1.4; section 18.3. |
| D-28 | TypeScript, Biome and Joinbud own distinct editor features; unsaved analysis and generated contracts have explicit coherence rules. | Required correctness and compatibility boundary. |
| D-29 | Zed's host-required WASM adapter is a narrowly isolated editor artifact; it contains no compiler/analysis/runtime engine. | Explicit PH-04 scope clarification; separate adapter audit required. |

### 2.3 Ambiguous wording resolved without blocking drafting

An earlier message mentions “Yew,” while repeatedly requiring React, a TypeScript runtime and no Phase 1 WASM; earlier discussion explicitly selected Vite. This PRD therefore assumes **React + Vite**. Yew's documented browser setup uses the WebAssembly target and is a different UI framework [S28]. Literal Yew adoption would require a separate scope decision and would conflict with D-02/D-05; coding agents MUST NOT add it based on that isolated word.

The reference to “later Angular—later Go” is treated as the user's correction to **Go**, not an instruction to build an Angular adapter. These assumptions are visible so that the repository owner can correct them before implementation if necessary.

### 2.4 Corrections to earlier exploratory examples

| Earlier idea | Contract in this PRD |
| --- | --- |
| Raw `signal()` automatically persists in every component | Explicit hooks are the runtime baseline; compiler syntax works only in validated transformed code. |
| Any service factory runs exactly once | One cached instance per owning injector generation; React may discard pure construction attempts. |
| Signals make only one component render in every situation | Selective signal notifications; React can also render because of props, context, parent work or state. |
| `merge()` is an Angular signal primitive | Joinbud defines snapshot composition explicitly; event-stream merge is a separate concept. |
| Schema type inference supplies all runtime fields | Erased TS types and Standard Schema alone cannot describe arbitrary form structure. |
| All service properties/providers can be removed automatically | Unknown access, escaping objects and observable registration force conservative retention. |
| A Rust/Go source file directly determines a WASM file | Package/module source analysis feeds a generated application entry and one consolidated output by default. |
| WASM functions become normal TS calls without a bridge | Generated declarations and executable binding/codec/loading layers are both necessary. |
| One WASM asset means one instance across all workers/requests | Compilation artifact, compiled module, instance and memory have distinct lifetimes. |
| A Promise makes CPU work nonblocking | Worker/thread/process scheduling must actually move the work. |
| HMR preserves arbitrary native memory or service closures | Preserve declared compatible state; recreate or restart on incompatible changes. |
| React Router chosen for Fumadocs also chooses every consumer app's router | Documentation hosting and application routing are separate; applications use the first-party Joinbud routing contract. |
| `kind: 'layout'` is needed to identify route placement | Components, children and explicit outlets define behavior; remove the public discriminator. Componentless parents are valid. |
| IDs contain the URL parameter schema | Parameters come from composed path patterns; query contracts are declared separately. |
| Every navigation needs `owner`, outlet name and ID | Ordinary ID navigation derives ancestry/outlet from the manifest; explicit ownership resolves relative or ambiguous live-instance updates. |
| `context.signal` is a reactive form signal | Name it `abortSignal`; it is the navigation attempt's platform cancellation object. |
| `draft.requestLeave()` is an already defined framework method | Use a documented draft interface, runtime confirmation token/provider and explicit leave guard. Permission to leave does not discard a draft before final navigation acceptance. |
| All guard contexts refer to the same route state | Enter/resolve use candidate `route`; leave uses committed `current`; child policies distinguish their declaring ancestor from the target child. |
| Generated route declarations already constitute a Joinbud LSP | They provide portable typed APIs; a language server also needs document state, protocol, host adapters, lifecycle and actual editor evidence. |
| A language server automatically controls TS syntax and colors everywhere | Existing grammars/type services remain; provider arbitration and optional semantic styling need host-specific proof. |
| A native LSP guarantees every editor adapter is native | Zed's procedural registration/launch extension is host-required WASM; PH-04 isolates that adapter from native analysis and application assets. |

## 3. Scope and three release phases

### 3.1 Release matrix

| Capability | Phase 1: foundation | Phase 2: Rust Compute | Phase 3: Go Compute |
| --- | --- | --- | --- |
| TS signals, DI, forms, stores and resources | Required | Maintain/measure | Maintain/measure |
| React SPA, streaming SSR, hydration | Required | Add compute-result transfer | Add Go-result transfer |
| First-party router, nested/lazy routes, guards/resolvers and primary/named outlets | Required; ROUTE-01–ROUTE-25 | Preserve; integrate optional compute resources | Preserve; integrate optional Go resources |
| Typed routes, query codecs, file-authoring option and router tooling | Required; generated per-app contracts | Retain lazy-route native roots | Equivalent Go liveness integration |
| Router server navigation/data protocol | Required with tested server/SPA modes | Add approved compute results | Add approved Go results |
| RSC | One explicitly pinned host integration fixture; separate adapter | Compute through same server boundary | Go through same boundary |
| Rust compiler, native CLI, Vite plugin | Required | Extend for compute reachability | Extend for Go adapter |
| Native Joinbud LSP and VS Code/Zed adapters | Required; LSP-01–LSP-20 | Add Rust bridge/ABI/source metadata | Add Go bridge/ABI/source metadata |
| Zed registration/launch artifact | Isolated host-required WASM shim only, PH-04 | Same tooling boundary | Same tooling boundary |
| Compiler native subprocess bridge | Required | Maintained | Maintained |
| Developer Rust business logic at runtime | Excluded | Required optional module | Maintained |
| Browser WASM | Excluded | Rust, opt-in | Rust and/or Go, opt-in |
| Native server compute | Excluded | Compatibility-gated adapter | Go process adapter first |
| Go compiler/runtime/tools | Excluded | Excluded | Optional module only |
| Bun standalone TS SSR packaging | Proof of concept without WASM | Verify WASM asset packaging | Verify Go process/asset packaging |
| Cross-language dead TS caller elimination | Interface design and TS liveness fixtures only | Executable Rust acceptance suite | Equivalent Go suite |
| Performance evidence | Establish baseline and Phase 1 measurements | Add overhead/benefit comparisons | Repeat with Go |
| Documentation application and checked API reference | Fumadocs, guides and real foundation API pages | Add Rust Compute guides/contracts | Add Go guides/contracts |

Phase 1 is a complete initial product release, with multiple internal iterations. It is not only a workspace scaffold. Phase 2 must not be used to postpone Phase 1 lifecycle, SSR, forms or routing correctness. Routing adds a substantive 1.R0–1.R6 track; editor support adds 1.L0–1.L4. Both are required Phase 1 release work alongside the existing foundation.

### 3.2 Phase 1 boundary enforcement

**PH-01:** A default Phase 1 app MUST build and run with no `.wasm` assets, no WASM initialization path, no `wasm32` target installation and no Go installation. The first-party build dependency graph must not silently select a WASM compiler fallback. A native Rust binary or tested native addon is build tooling, not runtime compute.

**PH-02:** Missing native tooling on a platform produces a clear supported-platform/source-build diagnostic or uses the native subprocess path. Do not circumvent PH-01 by installing a WASI shim.

**PH-03:** Ordinary consumers of published runtime ESM packages MUST NOT need Bun, Cargo, Rust or Go merely to execute their app. Framework contributors need Bun and Rust; optional compiler consumers receive matching prebuilt native tooling or a documented source-build route.

**PH-04 — Zed host-adapter exception:** To deliver the requested Zed integration, Phase 1 MAY contain the thin procedural Zed extension artifact required by that editor. It is built separately for the pinned host extension target and contains registration/launch/configuration translation only. The Joinbud LSP, compiler and shared analyzer remain native Rust processes/libraries. The adapter must not import those analysis/runtime/compute crates or ship in app/docs/server/runtime/compiler packages. Exclude its package from the default native Cargo workspace or prove equivalent target isolation; normal app/native-tool builds require no WASM target. The phase scanner must audit the exact adapter artifact/dependency graph separately and reject all other first-party WASM paths and every leak. No broad editor/devtools exemption, WASI compiler fallback or Phase 1 application compute is allowed. This is an explicit clarification of the earlier blanket wording, not a claim that Zed extensions themselves are WASM-free [S70, S71].

### 3.3 First-party demo applications

| Demo | Purpose |
| --- | --- |
| Selective counter tree | Prove distant leaf subscriptions and stable injector context. |
| Multi-editor invoice form | Prove independent DI scopes, nested arrays, Zod validation, identity and reset semantics. |
| Routing workbench | Root and lazy invoice routes; typed IDs and query contracts; componentless groups; primary/inspector/modal outlets; dirty-form leave checks; cancellation, wildcard/error distinctions, direct links and history. |
| Editor contract workspace | VS Code and Zed fixtures for standard TSX plus Joinbud routes/services, unsaved edits, typegen freshness, navigation/refactors, provider coexistence and multiple application roots. |
| SSR storefront | Prove per-request user/state separation, resource loading, streaming and hydration. |
| RSC boundary fixture | Prove server-only services and serializable data passed to a client editor using one named host adapter. |
| Benchmarked baseline app | Same interactions and outputs in native React and Joinbud variants. |
| Rust compute demo, Phase 2 | Bulk computation, typed bindings, tree shaking, workers and live replacement. |
| Go compute demo, Phase 3 | Contract parity and measured language/runtime overhead. |

## 4. Architecture and ownership

### Figure 1 — Build-time and runtime separation

```mermaid
flowchart TD
  Source["Application TS and TSX"] --> Vite["Vite integration"]
  Vite --> Compiler["Rust compiler and CLI"]
  Compiler --> JS["Transformed ESM and source maps"]
  JS --> Bundle["Host bundler and TypeScript checks"]
  Bundle --> Browser["React and Joinbud TS runtime"]
  Bundle --> Server["React SSR and request-scoped TS runtime"]
  Rust["Optional Rust application code: Phase 2"] --> Compute["Compute export analysis and native build"]
  Go["Optional Go application code: Phase 3"] --> Compute
  Compute --> Assets["Typed bridges and selected compute artifacts"]
  Assets --> Browser
  Assets --> Server
```

The Rust compiler is not a browser dependency. The Vite plugin is a thin TypeScript host integration layer. Vite, the selected bundler, TypeScript and language compilers keep their existing responsibilities; Joinbud's Rust code performs Joinbud-specific analysis and orchestration.

### 4.1 Five distinct architectural graphs

| Graph | Owner and purpose |
| --- | --- |
| Injector hierarchy | Resolves a token and identifies the owner/lifetime of its service instance. |
| Runtime reactive graph | Tracks actual signal reads and notifies changed consumers. |
| React render tree | React owns scheduling, reconciliation, commits and hydration. |
| Route definition and matched outlet graph | Router owns URL recognition and accepted/pending route branches; declarations, live route instances and outlet namespaces are distinct. |
| Build reachability graph | Determines conservatively which code/artifacts are needed in a target build. |

Do not use the injector tree as the signal broadcast mechanism. Do not mistake dynamic runtime dependencies for a complete statically known call graph. Do not infer runtime subscriptions from what the bundler retains.

A matched route can retain an injector across child navigation, and a componentless route may provide services without rendering UI. A route tree therefore does not imply a one-to-one mapping to the injector or React tree. The router coordinates them through explicit instance ownership and accepted snapshots; section 8A defines that contract.

### Figure 2 — Deep consumer update without ancestor signal subscriptions

```mermaid
flowchart TD
  Parent["Parent: owns injector"] --> Writer["Child: invokes action"]
  Parent --> Mid["Intermediate component"]
  Mid --> Leaf["Deep leaf: reads count"]
  Mid --> Other["Sibling: reads label"]
  Parent -. "provides" .-> Service["Shared service instance"]
  Writer -. "increment" .-> Count["count signal"]
  Service --> Count
  Service --> Label["label signal"]
  Count -. "subscription" .-> Leaf
  Label -. "subscription" .-> Other
```

In the controlled fixture, changing `count` schedules its subscribers; the writer and ancestors have no signal subscription merely from providing/injecting the service. Separate props/context updates remain React's responsibility [S03, S04].

### 4.2 Ownership rules

Every effect, subscription, async operation, form subtree and compute handle has an explicit owner. Scope disposal stops owned work, prevents late publication and releases references. Borrowed objects, externally provided service values and shared infrastructure are not disposed unless ownership was explicitly transferred.

Request state is never cached in a process-global application injector. A long-lived cache must state whether its keys include request/tenant identity and whether its values are safe to share. Scope identity is distinct from a service token and from a compute artifact ID.

Navigation additionally distinguishes committed owners, retained owners with staged candidate data, and new provisional owners. Cancellation releases only its own provisional work; it cannot mutate or dispose the displayed route. Route ID, route-instance identity, navigation generation, hydration generation and browser-history entry identity are separate values. Release exited scopes after the relevant React/stream leases end, not merely when recognition completes.

## 5. Workspaces, packages and distribution

### 5.1 Initial repository shape

The paths below are proposed repository-relative paths. The repository location will be supplied separately by the owner. Do not initialize a new product repository in an arbitrary location merely because this PRD exists.

```text
joinbud/
  package.json
  bun.lock
  bunfig.toml
  Cargo.toml
  Cargo.lock
  rust-toolchain.toml
  tsconfig.json
  biome.json
  tsdoc.json
  .editorconfig
  AGENTS.md
  docs/
    PRD.md
    ARCHITECTURE.md
    API.md
    COMPATIBILITY.md
    BENCHMARKS.md
    CONTRIBUTING.md
    CODE_DOCUMENTATION.md
    decisions/
    reviews/
  packages/
    signals/
    di/
    react/
    forms/
    store/
    resource/
    router/
    http/
    interop/
    ssr/
    compiler/
    vite/
    testing/
    devtools/
  crates/
    joinbud-compiler/
    joinbud-analysis/
    joinbud-lsp/
    joinbud-protocol/
    joinbud-route-manifest/
    joinbud-cli/
  editors/
    vscode/
    zed/                  # isolated Cargo workspace; explicit adapter build
  apps/
    docs/
      package.json
      vite.config.ts
      source.config.ts
      content/docs/
      .generated/api/
    playground/
    invoice-demo/
    routing-demo/
    ssr-demo/
    rsc-fixture/
  benchmarks/
    scenarios/
    baselines/
    harness/
  tests/
    fixtures/
    browser/
    integration/
    lsp/
    editors/
  scripts/
    docs/
    routes/
```

Create packages when their iteration begins, not as dozens of empty released placeholders.

`joinbud-analysis` supplies reusable framework analysis to compiler/CLI/LSP hosts; `joinbud-lsp` owns editor sessions and protocol. `editors/vscode` is a thin private Bun-workspace package. `editors/zed` has its own pinned Cargo lockfile/target and is excluded from the native root workspace under PH-04. Its explicit build/quality jobs do not add a WASM target requirement to ordinary compiler/LSP consumers. No editor package becomes a dependency of a runtime barrel.

The `packages/router` workspace owns the headless router and dedicated server export. `@joinbud/react/router` is an isolated export of the existing React package with an optional router peer; importing the basic React adapter must not pull it in. `joinbud-route-manifest` is build-time Rust work; a separate crate is optional if equivalent ownership is clearer inside the compiler. Generated application `.joinbud/` route contracts are derived output with source/hash provenance, not manually maintained definitions. The private `apps/docs` workspace owns the Fumadocs application, authored MDX and generated API content; `scripts/docs` owns its build-time extraction/coverage tasks. Root `docs/` retains architecture, PRD, ADRs and contributor records; link or deliberately ingest those files without maintaining duplicate authoritative copies. Phase 2 adds compute SDK/codegen/worker packages and Rust compute crates. Phase 3 adds `go.work` and Go adapter modules. There is no Phase 1 Go workspace.

### 5.2 Package dependencies

| Package | Responsibility | Allowed dependency direction |
| --- | --- | --- |
| `@joinbud/signals` | Reactive graph, scheduler, state primitives and reactive scope | No React, browser DOM, compiler, forms or compute dependency. |
| `@joinbud/di` | Tokens, providers, hierarchy and service lifetimes | Small shared lifecycle contract; no React dependency. |
| `@joinbud/react` | Context/hooks/observer adapter | Signals + DI; React/React DOM are peers. |
| `@joinbud/forms` | Recursive field nodes, validation and bindings | Signals; React bindings in a dedicated export. Standard Schema imported as types where possible. |
| `@joinbud/resource` | Async state, cancellation, cache policies | Signals and explicit scope contract. |
| `@joinbud/router` | URL/matcher/navigation state, DI guard/resolver pipeline and route contracts | Signals + DI and explicit resource contracts; no mandatory React, Node server host, compiler or compute dependency. |
| `@joinbud/react/router` | Provider, links, primary/named outlets, hooks and React owner leases | Dedicated export; basic React entry stays independent; router is an optional peer for this export. |
| `@joinbud/router/server` | Server navigation/data handler and SSR route preparation | Dedicated server export; integrates `@joinbud/ssr`; absent from browser manifests. |
| `@joinbud/store` | Structured and normalized state | Signals, no mandatory React. |
| `@joinbud/http` | Optional fetch/interceptor integration | Resource/core contracts; no forms dependency. |
| `@joinbud/interop` | Observable adapters | RxJS is optional; not imported by basic signals. |
| `@joinbud/ssr` | Snapshot codec, request scope, rendering adapters | Dedicated server/client subpath exports. |
| `@joinbud/compiler` | JS interface to native compiler | Build-only; never imported from runtime barrels. |
| `@joinbud/vite` | Vite plugin and HMR integration | Compiler; peer dependency on pinned supported Vite. |
| Native `joinbud-lsp` / shared `joinbud-analysis` | Editor process and framework analysis | Native developer tooling only; analysis reused by compiler, no application import path. |
| Editor adapters | VS Code client and isolated Zed registration/launch shim | Editor-host APIs plus native executable contract; no runtime dependency or embedded analyzer. |
| `@joinbud/testing` | Test scopes, overrides, scheduler flush, render probes | Relevant runtime packages; no production import. |
| `@joinbud/devtools` | Opt-in runtime inspection + local tooling | Development-only exports with data redaction. |

An optional `@joinbud/core` convenience entry may re-export signals and DI, but MUST NOT create a compulsory forms/HTTP/router/compute dependency. Avoid cycles between packages; enforce dependency boundaries in CI.

### 5.3 Workspace and tooling requirements

**WS-01:** Use Bun's workspace support and `workspace:*` dependencies; commit a single root Bun lockfile [S13]. Use Cargo workspace membership, shared metadata and a root Cargo lockfile [S14]. No mandatory Nx or Turborepo.

**WS-02:** Pin compiler, Bun, TypeScript, Rust, Vite, React, native bindings, schema fixture and browser-test versions, plus Biome, Fumadocs/MDX/UI, documentation extraction/checking and any scoped supplemental checkers. Record OS/CPU and tool-host support, including a compatible Node host if a selected docs tool requires it; Bun remains the workspace package manager/orchestrator. Build source, quality reports, documentation and releases from locked dependency graphs; do not fetch an unpinned latest tool in CI.

**WS-03:** Required root task interfaces: `bun run dev`, `build`, `test`, `typecheck`, `lint`, `format`, `format:check`, `docs:dev`, `docs:generate`, `docs:check`, `docs:build`, `examples:check`, `quality`, `test:browser`, `test:ssr`, `routes:generate`, `routes:check`, `test:router`, `test:lsp`, `test:editors`, `build:editor-adapters`, `bench:editor`, `bench`, `analyze`, and `verify:phase`. Rust tasks include `cargo test --workspace`, format checking and Clippy. Section 5.7 defines the quality-command behavior. Scripts must propagate failures and work without shell-specific command chaining.

**WS-04:** Emit ESM, `.d.ts` and source maps. Use explicit package exports/conditions. Keep TypeScript checking and declaration generation as real gates; transpilation alone is not checking. The chosen Oxc parser/semantic crates do not replace this gate [S16].

**WS-05:** Phase 1 native CLI is built with Cargo. Bun executable packaging is a separate optional application/server deployment check, not how browsers execute the library. A Vite client bundle must remain browser JavaScript. Embedding assets requires a tested packaging step [S26].

**WS-06:** Source builds need Rust; ordinary runtime consumers do not. Compiler packages select verified prebuilt executables for supported platforms. Installation errors must be actionable. No undocumented post-install downloads or automatic system toolchain modifications.

**WS-07:** Introduce route generation/check commands during 1.R0/1.R1 as real bounded tools/fixtures and complete production graph/type/HMR integration in 1.R5. Generated IDs/path metadata and declaration files carry their input and tool-version fingerprints. CI checks freshness without silently rewriting tracked source. A missing or invalid generation must not widen navigation types to `string`/`any`.

**WS-08:** Add LSP/editor tasks as their real implementations arrive in 1.L0–1.L4. Pin the protocol/library versions, native host support, TS semantic integration, VS Code client and Zed API/target. Keep adapter builds explicit; native workspace tests remain independent of the Zed WASM target. CI runs protocol/analysis checks plus actual host fixtures and the PH-04 isolation audit. Do not use successful placeholders or a generic LSP mock as evidence that both editors work.

### 5.4 Formatting, linting and declaration conventions

**QUAL-01 — One owned toolchain:** Biome is the default formatter, linter and import-organization tool for first-party TypeScript, JavaScript, TSX/JSX and JSON/JSONC. Install the pinned package as a workspace development dependency and use its local binary through root scripts. Keep one root configuration, with narrowly justified package/file overrides, and align editor settings with it. Do not run competing general-purpose formatters over the same files. Record the chosen version's language support: use Biome for CSS, Markdown and other repository formats only where that version's support has been verified; give unsupported formats a pinned, scoped checker/formatter. Experimental embedded-language support is not evidence that documentation code blocks have been checked. Rust and Go are handled separately under DOC-05 [S31–S33].

The Joinbud LSP does not register another formatter. Editor setup must retain Biome ownership and explicitly resolve host defaults or duplicate lint providers. Joinbud compiler-contract diagnostics have distinct rule ownership; see LSP-09/LSP-14.

**QUAL-02 — Interfaces and aliases:** Prefer `interface` for named object models, service contracts, public options/results and intentional augmentation points. Use `type` for unions, tuples, primitive aliases, mapped/conditional types, indexed-access results and other derived expressions. An object alias deliberately unavailable for declaration merging is permitted with a recorded reason and a narrow lint suppression. Declaration merging is reserved for documented extension points; ordinary domain variants should use explicit extension. The forms and DI APIs MUST accept equivalent supported object models expressed as interfaces or object aliases. Do not accidentally require a string index signature merely to accept a fixed-field model. Neither declaration supplies a runtime token, schema, default value or controller [S30].

**QUAL-03 — Formatting baseline:** Adopt two spaces for web-source indentation, LF line endings, a final newline, a 100-column target, single quotes in JS/TS, semicolons, trailing commas where the pinned formatter emits them, and parenthesized arrow parameters. JSON keeps double quotes; Rust and Go follow their native formatters. The formatter's valid syntax-specific output takes precedence over manual alignment. Treat the configuration as the authority, not an editor-specific preference. Preserve readable Markdown tables, fenced language labels, diagrams and directives when formatting documentation.

The following is the intended Biome configuration baseline; iteration 1.0 must validate it against the selected pinned version, add its matching schema reference and define the repository's supported path/exclusion inventory. It is not a claim that Biome has already been installed in a Joinbud repository [S31, S34, S35].

```json
{
  "root": true,
  "formatter": {
    "enabled": true,
    "indentStyle": "space",
    "indentWidth": 2,
    "lineWidth": 100,
    "lineEnding": "lf"
  },
  "javascript": {
    "formatter": {
      "quoteStyle": "single",
      "semicolons": "always",
      "trailingCommas": "all",
      "arrowParentheses": "always"
    }
  },
  "linter": {
    "enabled": true,
    "rules": {
      "recommended": true,
      "style": {
        "useConsistentTypeDefinitions": {
          "level": "error",
          "options": {
            "style": "interface"
          }
        },
        "useImportType": "error"
      }
    }
  },
  "assist": {
    "enabled": true,
    "actions": {
      "source": {
        "organizeImports": "on"
      }
    }
  }
}
```

**QUAL-04 — Lint policy:** Enable the selected version's recommended rules and explicitly configure the declaration/import rules above; do not assume a non-recommended rule is automatically enabled. Evaluate correctness, suspicious constructs, Hooks, accessibility, unused bindings and promise-handling rules against the actual APIs and fixtures. Record any required checks not provided by Biome and implement only a scoped supplement for those gaps. Do not enable every experimental/nursery rule by default. Use `import type` for type-only dependencies where appropriate and retain explicit side-effect imports when required. Full TypeScript checking, including package declarations, remains a separate mandatory gate; a clean Biome report does not establish type correctness. The interface-conversion fixer is classified as unsafe by Biome, so automatic unsafe fixes are not permitted in the normal formatting/CI path [S34, S35].

### 5.5 Source documentation and commenting discipline

**DOC-01 — Public contracts:** Every public export, interface/type, public property, method, callable signature and overload MUST have meaningful source documentation or an explicitly resolved inheritance/re-export link to its canonical documentation. Use TSDoc-compatible `/** ... */` comments for TS/TSX public contracts. Cover symbols reachable from package exports and generated declaration surfaces, including inferred service-returned members; an API does not become exempt because its type is inferred. Package/module entry points must explain purpose and server/client availability [S36].

| Contract aspect | Required documentation when applicable |
| --- | --- |
| Purpose | A concise summary of the concept or observable behavior; do not merely repeat the identifier. |
| Inputs and generics | `@param` and `@typeParam` explanations, valid ranges, units, optional/null behavior and constraints. |
| Results | `@returns` semantics, snapshot/mutability expectations and ownership of a returned cleanup function or handle. |
| Defaults | Actual defaults and special values, using `@defaultValue` where supported. |
| Reactive behavior | Tracked versus untracked reads, equality, batching, scheduling and publication behavior. |
| Lifetime | Scope ownership, activation/disposal obligations, resource release and behavior after disposal. |
| Failure and concurrency | Relevant `@throws`, rejected promises, cancellation limits, stale-result policy and externally visible side effects. |
| Environments | Browser/server/RSC availability, SSR request isolation and hydration constraints. |
| Usage | A compiling `@example` for nontrivial public entry points, linked to its maintained fixture. |
| Change policy | `@deprecated` with a replacement/migration path, or an explicit experimental status when relevant. |

Use `@remarks` for supporting behavior and `{@link ...}` for resolvable references. The TSDoc parser and Fumadocs export/render adapter must agree on supported tags and preserve their meaning. TSDoc is the source-comment convention; it does not require the TypeDoc product. Do not repeat TS type syntax in JSDoc-style `{Type}` annotations, invent filler return documentation for trivial `void` methods, or add an irrelevant errors section solely to satisfy a template. Inherited documentation is allowed only when behavior remains equivalent; overridden behavior requires its own explanation. A `readonly` type or read-only signal facade must not be described as deeply freezing a value unless that runtime behavior is implemented.

**DOC-02 — Internal reasoning:** Internal modules and nontrivial helpers MUST explain their responsibilities and relevant invariants. Comments should explain why an algorithm or safeguard exists: speculative-render ownership, scheduler ordering, stale-generation rejection, array identity, conservative liveness retention, codec ranges, memory transfer and native safety boundaries. Document behavior at the declaration and explain local implementation reasons beside the relevant code. Do not narrate every obvious statement, enforce a comment-percentage quota, duplicate an entire guide in a comment, or leave generated placeholder prose. Temporary workarounds state their reason, issue/ADR reference and removal condition. A stale or misleading comment is a defect and must be updated with the behavior it describes.

**DOC-03 — Fumadocs API reference and independent coverage:** Use Fumadocs to publish the TS API reference alongside authored guides. Use the pinned `fumadocs-typescript` integration for supported object/interface tables, preferably through build-time `remarkAutoTypeTable` processing for the Vite documentation app. Its table generation is a presentation/extraction helper, not proof of complete package/API coverage. The direct `AutoTypeTable` component is server-only and filesystem-dependent, and the documented table input supports object types; standalone functions, overloads, callable signal interfaces, generic signatures and re-export navigation need the checked API-page pipeline below [S38, S45].

Maintain an explicit API inventory from actual package exports, declaration entry points and public member/signature traversal using a compatible pinned TypeScript semantic API. Supplement the official Fumadocs helper with a bounded build-time extractor/adapter for those required public symbol kinds. Serialize a deterministic API model and render it as generated MDX/JSON consumed by Fumadocs. Include stable package-qualified symbol/overload IDs, signatures, canonical source links and parsed comments. Preserve named/generic/recursive type references rather than requiring unbounded expansion of form types. Reuse upstream type resolution; do not implement a new TS parser or pretend Oxc syntax analysis is a full type checker. Pin and test the extraction API against the selected TypeScript/Fumadocs versions; current compiler APIs and helper support are version-specific [S49]. No TypeDoc package, TypeDoc plugin or TypeDoc JSON model is required for this path.

Compare the source inventory to generated pages and member/signature records before presentation filtering. Missing public symbols, missing required comments/tags, unresolved inheritance/re-exports, broken symbol links, duplicate IDs and unsupported public constructs fail `docs:check` with actionable diagnostics. A public symbol marked `@internal` cannot silently disappear from the coverage report; resolve the public export or its documentation policy explicitly. Resolve each package with its effective TS project/configuration and build a cross-package symbol index. A successful Fumadocs build or type table is not a substitute for this check. Keep the TSDoc parser, symbol-aware coverage and clarity review required by DOC-01; build the initial supported extraction cases in iteration 1.0 and extend them before publishing each new API surface.

Preserve standard TSDoc semantics when adapting the output. In particular, Fumadocs' documented type-table annotations can use `@remarks` as a type-display hint and `@internal` to hide a row. Joinbud uses `@remarks` for explanatory text: normalize comments or render tables from the checked API model so that remarks are not swallowed, used as the actual TS type or counted as proof of coverage. Validate renderer-specific tags separately, and prove `{@link ...}` and supported inherited documentation resolve correctly [S38]. Code/source signatures and documentation text must be escaped or safely serialized when producing MDX, rather than interpolating arbitrary text into executable JSX.

Generated API content belongs under `apps/docs/.generated/api/` or the documented build-artifact equivalent. Source comments remain authoritative for API details; `apps/docs/content/docs/` contains authored guides for workflows, design rationale and migration. Produce an API inventory/coverage report and docs artifact tied to the reviewed commit. Updating an API, semantics, defaults or examples requires aligned docs in the same change. Documentation checking starts with the initial real exports in iteration 1.0 and grows with each package, rather than being postponed to the release iteration.

**DOC-04 — Examples and links:** Every public example must be classified as a complete runnable example, a contextual fragment with a maintained enclosing fixture, or an intentional failure case. Type-check complete/contextual examples against the actual package exports; rendering Fumadocs/MDX or highlighting a code fence does not type-check it. Run examples when they claim observable behavior needing execution, and assert expected diagnostics for negative examples. Do not make intentionally dead DCE functions live merely to satisfy unused-binding lint rules. Validate local documentation links and anchors, generated API links, frontmatter/route metadata and the Markdown/diagram syntax used in published docs. A comment-only change must invalidate affected docs outputs; runtime recompilation follows actual compiler/cache dependencies and is not required solely to rebuild documentation.

**DOC-07 — Documentation application:** Create a private Bun workspace at `apps/docs` using Fumadocs with a supported React Router + Vite integration.

This is the documentation host only. The first-party Joinbud router in section 8A is the consumer application router. Do not treat Fumadocs' React Router dependency as an application fallback or claim Fumadocs works on the new router without a separately tested integration. Pin `fumadocs-core`, the selected Fumadocs UI variant, `fumadocs-mdx`, the TypeScript integration when used, and compatible React/Router/style dependencies. Record whether `fumadocs-ui` resolves to the Radix package or the official Base UI alias; do not mix incompatible UI variants. The documentation app does not require changing Joinbud's application renderer, selecting Next.js, or enabling an RSC-only docs path. Validate any Node/Bun host requirements rather than assuming the scaffolder and production build use identical runtimes [S37, S46].

| Documentation layer | Source of truth and responsibility |
| --- | --- |
| Guides, tutorials and architecture | Authored Markdown/MDX and linked repository design records. |
| Interfaces, functions and API members | Source/declaration symbols and TSDoc comments, exported through the checked API model. |
| Interface/property tables | Build-time Fumadocs TypeScript helper or rendering of checked model data, with tested tag/signature semantics. |
| Site layout, navigation and search | Fumadocs application and its version-pinned content/search configuration. |
| Documentation correctness | Independent symbol/tag/link/example checks and peer review; not inferred from visual rendering. |

The initial docs site must provide getting started/install guidance, package navigation, DI/signals/forms/routing/SSR guides, API pages, accessible responsive navigation and search, code-copy blocks, existing architecture diagrams and links to working examples. Label later-phase compute material as planned until its implementation is accepted. API routes/anchors and release labels must identify the package/revision; preserve links or record redirects when they change. Documentation content/shape edits must refresh the local preview, and signature/comment edits must regenerate affected API pages. Use the same stable symbol inventory for navigation and API search so newly generated pages are discoverable.

Keep extraction, compiler access, filesystem reads and source-document parsing at build time. Docs browser code receives only the generated presentation/search data and intended interactive examples. Use build-time syntax highlighting with Shiki's JavaScript RegExp engine and a pinned JavaScript search path, initially Fumadocs' FlexSearch integration. Do not silently select Oniguruma/WASM, a WASM highlighter, or a scaffolded search backend without checking its dependencies. Verify the Phase 1 docs build and network behavior contain no WASM assets or initialization paths, as required for the other Phase 1 apps [S47, S48].

Select and document the docs delivery mode in iteration 1.0. Prefer prerendered/static content with a generated static search index where the chosen React Router/Fumadocs versions support it. A static build must actually emit the pages, search JSON and assets and work on direct navigation; a runtime `/api/search` handler is not a static search artifact. If an SSR docs host is needed, document and test that host explicitly. Build/local preview do not authorize public deployment. Import authored MDX only from the trusted repository content set, and constrain generated type-table/source paths to the intended project files.

### 5.6 Rust, Go and generated-code documentation

**DOC-05 — Native source standards:** Rust uses the pinned toolchain's `rustfmt`, Clippy and rustdoc. Require `///` documentation for public items, fields and variants, and `//!` module/crate documentation. Explain relevant `# Errors`, `# Panics` and `# Safety` contracts; document every unsafe boundary and its caller/implementation obligations. Apply `deny(missing_docs)` to the intended first-party public surface and fail broken intra-doc links under rustdoc; configure narrow documented allowances for generated/vendor/test material rather than lowering the workspace policy. Run rustdoc and applicable doctests separately from ordinary unit tests. Internal compiler algorithms require the invariant comments in DOC-02 [S39–S42].

Go requirements begin in Phase 3: use `gofmt`, `go vet`, package/exported-symbol doc comments and example tests with the pinned Go toolchain. Add an exported-documentation coverage check; `go vet` alone is not proof that comments are complete. A check using `gofmt -l` must explicitly fail if its output names any first-party file, rather than assuming the listing command fails automatically. Go doc comments explain applicable error, cancellation, ownership and side-effect behavior and follow Go's symbol-oriented conventions. Earlier phases must not install or invoke Go for quality checks [S43, S44].

**DOC-06 — Generated declarations and bridges:** In Phase 2 and later, carry source documentation and contract metadata through the language frontend and versioned compute IR into generated TypeScript declarations/reference pages. Generated docs must describe actual integer ranges, bigint encoding, execution backend, cancellation capabilities, error categories and handle/buffer ownership. A source doc comment must not claim a stronger bridge guarantee than the generated adapter provides. Include source provenance and a generated-file notice; edit the source or generator, not the emitted comments. Regeneration must be deterministic and detect stale output. Generated public declarations remain in documentation coverage even when mechanical linting excludes vendor/generated implementation files. Preserve public documentation in shipped `.d.ts`/reference outputs even if ordinary comments are removed from production JavaScript; preserve license notices and compiler/bundler directives according to their own requirements.

### 5.7 Quality commands, exceptions and completion gates

**QUAL-05 — Reproducible commands:** Implement these root task contracts using the pinned local tools and a platform-independent runner. CI checks do not mutate tracked source/configuration or apply fixes; generated reports may be written to designated artifact directories. Run full required checks on merge/release; changed-file developer checks are an optimization, not the only evidence.

| Root task | Required behavior |
| --- | --- |
| `bun run format` | Explicit local formatting writes through Biome and native formatters for the current phase; no unsafe lint fixes. |
| `bun run format:check` | Detect formatting drift without writes. Include `cargo fmt --all -- --check`; add the phase-gated Go formatting check later. |
| `bun run lint` | Run required Biome lint rules and native lint checks without writes; warnings fail unless narrowly approved. |
| `bun run typecheck` | Run the full TS checker and declaration/consumer type fixtures separately from linting/transpilation. |
| `bun run docs:dev` | Start the local Fumadocs application and refresh authored content plus affected generated API pages. |
| `bun run docs:generate` | Produce deterministic API models/pages from actual public symbols/comments into the designated generated directory; no hand-editing of generated reference content. |
| `bun run docs:check` | TSDoc syntax, independent public API/member coverage, generated-model validation, routes/anchors/symbol links, native docs/doctests and stale-generation checks applicable to this phase. |
| `bun run docs:build` | Generate and validate API content, then build the Fumadocs site and its configured search/assets for the declared static or SSR delivery mode. |
| `bun run examples:check` | Type-check maintained public examples/fixtures and execute behavior-dependent examples. |
| `bun run quality` | Aggregate formatting/lint/assist checks, types, documentation and examples; return nonzero on any required failure and summarize every gate. |

For web sources, the aggregate CI path uses `biome ci --error-on-warnings` with the selected project paths/configuration; this checks formatting, lint and enabled assists without applying fixes. Required rules cannot be downgraded to informational diagnostics to evade the gate. The Rust path includes `cargo clippy --workspace --all-targets -- -D warnings`, plus rustdoc and doctests for the documented target/feature matrix. Do not blindly pass `--all-features` when features conflict. Pass flags/environment safely through the runner and preserve diagnostics and failing exit codes [S32, S40–S42].

**QUAL-06 — Narrow exceptions:** A suppression identifies the rule, location, technical reason and relevant issue/decision when temporary. Generated/vendor output, parser-error fixtures and intentionally unused DCE fixtures may need separate checking profiles, but those profiles must be inventoried and tested. Excluding generated runtime files from mechanical lint does not exclude their public declarations from documentation/contract checks. No blanket `any`, `@ts-ignore`, file-wide suppression, disabled documentation category or skipped package merely to obtain a green build. Use reviewed, targeted exceptions when behavior genuinely requires them; `@ts-expect-error` in negative type fixtures must still correspond to an expected diagnostic.

**QUAL-07 — Tool and phase isolation:** Formatting, linting, API extraction, TSDoc and supplemental checks are contributor/build dependencies. Fumadocs UI, its third-party React Router host, styles and search packages are dependencies of the private documentation app only; its own browser UI assets are expected. The optional first-party `@joinbud/router` is a consumer runtime module when explicitly used. Neither docs-only UI dependencies nor extraction/compiler tools may enter published Joinbud runtime packages or ordinary consumer-app bundles. They must not force ordinary consumers to install Bun/Rust/Go or introduce WASM into a Phase 1 app. The docs site must not ship filesystem/TS-compiler extraction code to its browser. Record docs build/asset costs separately from Joinbud runtime and native-compute benchmarks; a change in documentation tooling is not evidence of a runtime performance change.

**QUAL-08 — Reviewable completion:** Each iteration includes the relevant source comments, current API documentation, valid examples and passing quality reports. Peer review assesses whether the explanations match actual behavior and whether a new contributor can understand the contract without reverse-engineering its implementation. Machine coverage can detect missing documentation; it cannot certify clarity. All public contracts and changed nontrivial internals need the appropriate documentation before the work item or phase is marked complete.

## 6. Functional dependency injection

### 6.1 Public model

```ts
import { createInjector, service, token } from '@joinbud/di';
import { computed, signal } from '@joinbud/signals';

/** Base URL supplied by the application for its HTTP-facing services. */
export const API_BASE = token<string>('API_BASE');

/** Descriptor for counter state created lazily in the injector that provides it. */
export const CounterService = service(
  () => {
    const count = signal(0);
    const double = computed(() => count() * 2);
    return {
      /** Read-only access to the current count; reads can be tracked. */
      count: count.asReadonly(),
      /** Lazy derived value that is twice the current count. */
      double,
      /** Adds one to the count owned by this service instance. */
      increment: () => count.update((value) => value + 1),
    };
  },
  { name: 'CounterService', providedIn: null },
);

const root = createInjector({
  providers: [{ provide: API_BASE, useValue: '/api' }],
});
const editor = root.createChild({ providers: [CounterService] });
const counter = editor.get(CounterService);
counter.increment();
editor.dispose();
root.dispose();
```

`service()` returns a typed immutable descriptor containing a factory; it does not eagerly instantiate it. The returned interface type is inferred. Identical display names do not make two tokens equal; use stable runtime token identity. No ambient string-to-service lookup is enabled by default.

### 6.2 DI requirements

| ID | Requirement |
| --- | --- |
| DI-01 | Provide `token<T>`, `service<T>`, `createInjector`, synchronous `inject`, `runInInjectionContext`, explicit `get` and child injectors. |
| DI-02 | Support value, factory and existing-token alias providers, plus direct service descriptors. Class providers are not part of the public v1 architecture. |
| DI-03 | Resolve locally, then through parents; cache at the injector that owns the selected provider. A parent's factory resolves dependencies from that owner's context, not an arbitrary requesting descendant. |
| DI-04 | `providedIn: 'root'` lazily binds to the current application root; `null` requires explicit provision. Feature/component/request scopes are actual injector boundaries, not magical strings that locate themselves. |
| DI-05 | Explicitly providing a service in a child creates a child-owned instance. Two editor scopes are independent. A request root is not a server-process singleton. |
| DI-06 | Support optional lookup and clearly defined self/skip-self lookup. Invalid option combinations fail with a descriptive diagnostic. |
| DI-07 | Multi-providers return a stable ordered collection. Default is nearest injector's collection; explicit parent composition must be requested. Mixing multi and single providers for one token is an error. |
| DI-08 | Duplicate non-multi providers in one configuration are errors unless an explicit override helper is used. Aliases retain the target's identity and ownership. |
| DI-09 | Detect factory and alias cycles with the token path. A failed factory is not cached as a successful partial instance; retries follow an explicit reset/retry policy. |
| DI-10 | A synchronous context is restored with `finally`, including errors and nesting. `inject()` after `await` is invalid; capture dependencies before awaiting or pass an explicit injector. |
| DI-11 | Transient resolution is explicit programmatic construction and not the default in component rendering. Each transient needs an owner or caller-managed disposal. |
| DI-12 | Borrowed `useValue` objects are not disposed automatically. Disposal order is reverse acquisition/dependency-safe order, idempotent, with aggregated cleanup errors. |

### 6.3 Construction, activation and disposal

Route-aware ownership in section 8A extends these rules. A leave guard resolves through the current committed injector; an entry guard/resolver uses its candidate owner; an ancestor child policy resolves through the declaring ancestor. A retained scope stages new route data separately until acceptance. Route-level providers are real child injectors, and componentless route nodes may own them.

Separate these operations:

1. **Definition:** pure descriptor creation, safe at module scope.
2. **Construction:** pure allocation of closure-local state and lazy descriptors. React may replay or abandon a construction attempt.
3. **Activation:** effects, subscriptions, timers and I/O begin only after a committed React owner, or explicitly in an authorized server loader/application lifetime.
4. **Deactivation:** cleanup for an activation, including Strict Mode replay. The owner may activate again.
5. **Disposal:** final release of a generation and all owned resources.

Use `onActivate(() => cleanup)` for restartable external work and `onDispose()` for final lifetime cleanup. React does not provide a public synchronous flag identifying a cleanup as rehearsal versus permanent unmount. The adapter MUST use replay-safe deactivate/reactivate operations, explicit ownership generations and a validated bounded finalization strategy; it must not irrevocably dispose an instance that a replayed setup will reuse. Prefer explicit application/request owner disposal where available. A React-owned scope's deferred finalization must be cancellable by a renewed lease and tested against the pinned renderer lifecycle, rather than relying on an undocumented cleanup flag. Factories must not open sockets or issue fetches as a side effect of rendering. An abandoned render must not leave a published active service, retained observer or network operation [S01, S02].

The implementation ADR must define speculative scope ownership and committed scope publication before the first React integration PR is merged. A module-global mutable “current injector” must never remain installed across an `await` or across React renders.

An already active ancestor does not authorize immediate activation of a newly constructed lazy service during a descendant render. Stage the new service's work until that specific resolution has a committed owner/consumer, or until an explicit non-render activation request. The abandoned-first-resolution case is part of A-05, even when other services in that root are already active.

### Figure 3 — Independent editor scopes

```mermaid
flowchart TD
  Root["Application injector: shared configuration"] --> A["Editor A injector"]
  Root --> B["Editor B injector"]
  A --> AS["Invoice service A"]
  B --> BS["Invoice service B"]
  AS --> AF["Form values and metadata A"]
  BS --> BF["Form values and metadata B"]
```

An editor's unmount disposes its owned form/effects without disposing root services or another editor. Test provider replacement, multiple roots, nested scopes, failed initialization and out-of-order request completion.

## 7. Signals, composition and observability

Angular's signal and linked-signal concepts are design references [S09, S10]. Joinbud defines its own APIs and scheduling semantics; it does not claim drop-in Angular compatibility.

### 7.1 Core contracts

```ts
/** Controls whether a value observer receives the current value on subscription. */
interface SubscribeOptions {
  /**
   * Requests an initial value delivery under the subscription scheduler contract.
   * @defaultValue false
   */
  emitInitial?: boolean;
}

/**
 * Exposes the current value and observation of a signal without write operations.
 * @typeParam T - Value returned by reads and delivered to value observers.
 */
interface ReadonlySignal<T> {
  /**
   * Reads the current value and registers a dependency in an active collector.
   * @returns The current value; object values are not implicitly deep-frozen.
   */
  (): T;

  /**
   * Reads the current value without collecting a reactive dependency.
   * @returns The same current value available to a tracked read.
   */
  peek(): T;

  /**
   * Registers an explicitly owned value observer.
   * @param listener - Receives values published by this signal's scheduler.
   * @param options - Initial-delivery policy; no initial delivery by default.
   * @returns An idempotent unsubscribe function that the caller must release.
   * @remarks React rendering uses the adapter's commit-safe subscription path.
   */
  subscribe(listener: (value: T) => void, options?: SubscribeOptions): () => void;
}

/**
 * Adds synchronous writes to a signal's read and observation contract.
 * @typeParam T - Stored value type; changes use the signal's configured equality.
 */
interface WritableSignal<T> extends ReadonlySignal<T> {
  /**
   * Replaces the current value; equal values do not publish an update.
   * @param value - Next value to compare using the configured equality function.
   */
  set(value: T): void;

  /**
   * Derives and stores a next value from the current value.
   * @param updater - Synchronous computation of the next stored value.
   */
  update(updater: (value: T) => T): void;

  /**
   * Exposes read/observation operations over this same signal.
   * @returns A facade without write methods; nested values are not frozen.
   */
  asReadonly(): ReadonlySignal<T>;
}
```

These are behavioral contract sketches; implementation may use internal symbols without exposing mutable graph nodes.

| ID | API / behavior | Required semantics |
| --- | --- | --- |
| SIG-01 | `signal(initial, { equal? })` | Synchronous value, default `Object.is`; unchanged value publishes no update. No proxy/deep mutation tracking by default. |
| SIG-02 | `computed(fn, { equal? })` | Synchronous, lazy, cached read-only computation. Dynamic tracked reads define dependencies. No async callback or externally visible side effects. |
| SIG-03 | `linkedSignal({ source, computation })` | Writable derived state; a changed source recomputes according to declared reset/preserve policy. A manual write persists until a relevant source change. |
| SIG-04 | `untracked(fn)` / `peek()` | Suppress dependency capture for synchronous reads only. Writes still notify normal consumers. No tracking context crosses `await`. |
| SIG-05 | `batch(fn)` | Nested synchronous notification boundary. Reads see writes immediately; notifications/effects are deduplicated at outer exit. No rollback or isolation from explicit mid-batch reads. |
| SIG-06 | `combine(sources, projection?)` | Read-only snapshot aggregation/projection on the same computed engine; not an event log. |
| SIG-07 | `mergeSignals(record)` | Convenience snapshot aggregation of named signal values; identical key values reuse the result snapshot. Does not merge event streams or write back to sources. |
| SIG-08 | `select(source, selector, equal?)` | Derived selection with equality-controlled publication. No promise of deep observation when an object is mutated in place. |
| SIG-09 | `effect(fn)` | Owned, dynamically tracked side effect with cleanup before rerun and disposal. Initial execution follows activation and scheduler policy. |
| SIG-10 | `watch(sources, callback)` | Explicit tracked sources; callback reads are untracked. Carries current/previous snapshots and explicit initial-run option. |
| SIG-11 | `subscribe` | Value observer, idempotent unsubscribe, no implicit initial emission unless requested. The React adapter uses its own invalidation contract, not value-listener return types. |
| SIG-12 | `createReactiveScope`, disposal and test flush | Allow use outside React with explicit activation/ownership; deterministic tests can drain queued effects. |

`track()` is not required as a redundant alias for a normal signal read in v1. Developer-facing diagnostics must expose why a dependency was collected. `watchEffect` may be a documented alias later, not a second scheduler.

### 7.2 Derived-state behavior

Dirty nodes invalidate downstream dependencies. A clean computed read is cached; an invalid computed evaluates at most as needed to establish its current value. Publish to value observers only if the resulting selected value changes under its comparator. A runtime may propagate internal “possibly dirty” marks more broadly; that is not a changed public snapshot.

Replace dynamic dependency edges safely on evaluation. If a computation throws, retain enough invalidation information to retry when a dependency changes; document cached-error behavior and preserve collector restoration. Dependency cycles fail with a useful path. Equality functions and computations must not mutate the graph; detect obvious reentrant misuse in development.

Read-only signals prevent writes through that API; they do not deep-freeze nested objects. Default updates use immutable values. `update` reads its prior value without accidentally subscribing a surrounding observer to the signal being mutated.

### 7.3 Linked-state example

```ts
const options = signal(['IN', 'GB']);
const selected = linkedSignal({
  source: options,
  computation: (next, previous) =>
    previous && next.includes(previous.value)
      ? previous.value
      : next[0] ?? null,
});
selected.set('GB');
options.set(['IN', 'DE']); // selection becomes 'IN'
```

The extended computation receives previous source/value explicitly. Avoid undefined circular relationships where a linked value writes its own source. Linked state is not automatic two-way synchronization between arbitrary signals.

### Figure 4 — Dynamic observation

```mermaid
flowchart TD
  Mode["showRevenue"] --> Derived["visible amount computed"]
  Revenue["revenue"] -. "tracked while true" .-> Derived
  Expense["expenses"] -. "tracked while false" .-> Derived
  Derived --> UI["Subscribed UI"]
  Derived --> Effect["Owned audit effect"]
  User["username"] -. "untracked read" .-> Effect
```

Changing an untracked input alone does not rerun the effect. It is read fresh the next time another tracked dependency causes execution.

### 7.4 Effect scheduler

Default core effects run in a deduplicated microtask after a completed synchronous change/batch and only for active scopes. Derived values are consistent before consumers are notified. Effects may queue more work; add a development loop diagnostic and a bounded test flush, without claiming to solve arbitrary infinite user programs. A thrown effect/observer callback is reported through its owner's error channel after collector restoration; it must not prevent unrelated queued observers from settling. ADR 2 specifies cleanup-error aggregation and test-flush rejection semantics.

General effects do not have access to React's commit phase. `useSignalEffect` is a React-owned adapter that activates after commit. DOM layout work uses a separately named React adapter with documented commit timing. Do not expose a core `preRender` mode that falsely promises control of React's scheduler.

If a batch callback throws, already performed writes remain; restore the batching context and reconcile notifications before rethrowing. Async batches are rejected or explicitly end before the first await. Programmatic subscriptions can observe only the semantics documented for their selected scheduler; no exact browser-frame guarantee.

## 8. React integration and rendering

### 8.1 Explicit, compiler-independent baseline

```tsx
import { InjectionProvider, useInject, useSignalValue } from '@joinbud/react';
import { CounterService } from './counter-service';

const counterProviders = [CounterService];

/** Demonstrates a provider-owned counter whose display subscribes independently. */
export function CounterFeature() {
  return (
    <InjectionProvider providers={counterProviders}>
      <IncrementButton />
      <Intermediate />
    </InjectionProvider>
  );
}

function IncrementButton() {
  const counter = useInject(CounterService);
  return <button onClick={counter.increment}>Increment</button>;
}

function Intermediate() {
  return <CountDisplay />;
}

function CountDisplay() {
  const counter = useInject(CounterService);
  const count = useSignalValue(counter.count);
  return <output>{count}</output>;
}
```

No special compiler is needed for this syntax. `useSignal(initial)` creates component-owned state with React-compatible lifetime. Plain `signal()` remains suitable in services and explicit application scopes. `useInject()` is a Hook; `inject()` is the synchronous service-construction/programmatic API unless transformed by the Joinbud compiler.

### 8.2 Required integration contracts

| ID | Requirement |
| --- | --- |
| REACT-01 | Use public React APIs, primarily Context for a stable injector and `useSyncExternalStore` for subscriptions. No Fiber patching. |
| REACT-02 | The Context value is the injector identity, not a changing object of service values. A stable provider configuration does not recreate its scope per render. |
| REACT-03 | Provider configuration is fixed for a mounted scope. Changes use an explicit scope key/remount or documented replacement transaction; never silently mix old and new provider state. |
| REACT-04 | Snapshot getters are cached and immutable until their selected values change; subscription callbacks and cleanup have stable identities. |
| REACT-05 | Signal subscriptions are independent of injection. Unsubscribe on unmount and discard speculative dependency collectors after aborted renders. |
| REACT-06 | Catch updates that occur between render and subscription; verify snapshots before committing through React's external-store contract. |
| REACT-07 | Strict Mode replay, Suspense interruption, errors, multiple roots and changing props are mandatory correctness fixtures. |
| REACT-08 | Default reactivity does not promise control of React transition priority. An external-store write may cause React to restart transition work as blocking [S03]. |
| REACT-09 | Memoization is optional optimization, never a correctness assumption. Use measured compiler/memo compatibility to reduce parent-driven renders [S04]. |
| REACT-10 | Mutable service values must not change during render. Event handlers/actions perform updates; effects activate after commit. |

### 8.3 Automatic component instrumentation

The Vite compiler mode MUST make component signal reads automatically reactive within its explicitly documented supported syntax subset. Compiler adoption remains optional for application consumers, who can use the explicit hooks. It instruments a component body with one render-observer integration, not a variable number of Hooks per signal read. Runtime tracking handles conditional reads. Dependency collection is tentative until a successful committed subscription; it must not publish speculative effects or values.

The initial supported syntax is deliberately bounded:

- Imported Joinbud symbols are resolved by binding identity, including aliases; similarly named user functions are not transformed.
- Top-level unconditional `inject()` calls in recognized components lower to `useInject()`.
- Top-level unconditional local `signal()` declarations lower to the supported state Hook.
- Pure local `computed()` declarations may lower only when their captured inputs have a validated freshness contract. Stable signal inputs are the initial subset.
- Direct captures of changing props, render-local ordinary variables, conditionally created state, loop-created state, or escaping closures require a correct transform or an actionable diagnostic. There is no stale-props fallback.

Merely retaining the first computed closure freezes initial props. Mutating a shared “latest callback” ref during render can expose abandoned-render values. The implementation MUST prove that changing props update displayed results without leaking speculative values; otherwise use explicit signal reads and ordinary render calculations. This restriction is a supported-syntax boundary, not permission to produce incorrect code [S01, S27].

A runtime wrapper that simply invokes `Component(props)` is not an approved substitute for component instrumentation. React must retain ownership of component execution. Compiler on/off differential tests must compare behavior on equivalent supported examples.

### 8.4 Controlled notification example

Assume production mode, stable props/provider identities and no unrelated React work:

| Node | Injects service | Reads `count` | Signal-triggered notification when count changes |
| --- | --- | --- | --- |
| Parent/provider | Owns scope | No | No |
| Increment button | Yes | No | No |
| Intermediate | No | No | No |
| Deep counter | Yes | Yes | Yes |
| Name display | Yes | No, reads `label` | No |

Measure notifications, component calls, commits and DOM writes separately. React can traverse scheduling paths without calling every ancestor component. A subscribed component that itself renders children can cause descendant render work; selective subscription is not a universal render-count guarantee.

### 8.5 Routing integration boundary

The optional `@joinbud/react/router` export renders the accepted route/outlet graph and subscribes through the same cached immutable snapshot/ownership machinery. It MUST NOT patch Fiber, execute guards as render side effects, mutate candidate parameters into current service signals, or advertise that `startTransition` gives arbitrary external-store writes nonblocking semantics. Literal outlet declarations can be checked statically; conditional/dynamic JSX needs scoped runtime diagnostics. Route effects activate under the committed owner and exited scopes remain available while an old/suspended owner still needs them. Section 8A is the normative routing contract.

## 8A. First-party routing, typed navigation and outlets

### 8A.1 Product decision and execution boundaries

**ROUTE-01 — Phase 1 ownership:** Joinbud MUST provide its own routing engine as a Phase 1 capability. The engine owns matching, typed navigation, route identity, guards, resolvers, outlet branches, navigation cancellation and the connection to Joinbud DI. The runtime is TypeScript emitted as JavaScript; Rust performs build-time discovery, analysis, generation and diagnostics. No routing behavior requires WASM, Rust application compute or Go. This decision supersedes the earlier conversational recommendation of an application-level React Router adapter. React Router remains an independent dependency of the Fumadocs documentation host described in DOC-07; it is not a fallback engine inside Joinbud applications.

**ROUTE-02 — Modular integration:** Publish `@joinbud/router` for the headless runtime, `@joinbud/react/router` as a dedicated export of the existing React package, and `@joinbud/router/server` for server request integration. Keep React and router integration dependencies behind the appropriate exports/optional peers; importing ordinary DI, signals or forms MUST NOT pull in a router. Only dedicated SSR-facing entry points may depend on `@joinbud/ssr`. Existing applications may adopt nonrouting Joinbud packages independently. One Joinbud router root owns its route graph and history adapter; do not operate a second competing router over that same navigation surface.

The concepts are inspired by Angular, with explicit React ownership and Joinbud scheduling rules. They are not an Angular compatibility claim. The implementation must follow the routing track in section 20.2 and pass section 21.5. File-based authoring is an optional consumption mode within Phase 1; explicit declarations are the initial authoritative semantic model. No Next.js runtime, Flight protocol or RSC implementation follows merely from adopting familiar filenames [S07, S08].

### 8A.2 Route structure, identity and configuration validity

**ROUTE-03 — Structural declarations:** A route describes its behavior through `path`, `component` or `loadComponent`, `children` or `loadChildren`, optional `providers`, policies, data and outlet target. The public API MUST NOT require `kind: 'page'` or `kind: 'layout'`. A component surrounding a child outlet naturally supplies a routed layout. A componentless parent may group paths, guards and providers without creating UI. Reject incompatible combinations: simultaneous eager/lazy component definitions; simultaneous eager/lazy children unless a separately specified composition operator is used; and redirects combined with normal component/resolver activation. Empty-path defaults must state their full-match policy where a prefix would capture unrelated descendants.

**ROUTE-04 — Stable identities:** Explicit `id` values identify route declarations; `path` values identify URL patterns. Dots in an ID are naming conventions, not inferred path separators or parent relationships. IDs MUST be unique within an application router. A feature mounted repeatedly needs an explicit mount namespace or distinct declarations; silently colliding IDs is invalid. Preserve IDs across path changes when the logical navigation target remains the same. Compiler-generated internal IDs may identify unnamed grouping nodes, but public typed targets require stable, reviewable identities. Distinguish declaration identity from route-instance identity, which includes router root, owning ancestor instance and declared business identity.

Scope identity defaults to the matched declaration and its effective path-parameter values within its owning branch. A documented `scopeKey` may deliberately retain or distinguish instances, but must be deterministic, serializable where transferred, and consistent between server and browser. Query-only changes do not replace a scope by default. A changed invoice ID replaces/selects that invoice's scope even if React reuses the same component function. Arbitrary random values, module evaluation order and absolute source paths cannot provide hydration identities.

### 8A.3 Root routes, lazy feature routes and contextual examples

**ROUTE-05 — Lazy configuration graph:** Support an application root that mounts independently declared feature route trees through `loadChildren`, and lazy components through `loadComponent` [S50, S53]. Discovery MUST follow the configured root and a documented analyzable subset of literal lazy imports. Reading a lazy file during build/type generation must preserve its runtime import boundary. Do not execute arbitrary application code to discover routes or globally register every route-looking source file. Dynamically produced definitions need an explicit supported manifest/contract or a diagnostic that narrows the available static guarantees.

The following are contextual API fragments to implement and maintain in one enclosing fixture under DOC-04. They are not execution or type-check results. The referenced components, services and callback types must exist in that fixture before its checks can pass. Named models use interfaces; derived unions and function signatures may use aliases under QUAL-02.

```ts
// app.routes.ts
import { defineRoutes } from '@joinbud/router';

/** Declares the application routes and mounts the invoice feature lazily. */
export const appRoutes = defineRoutes([
  {
    id: 'workspace',
    path: 'workspaces/:workspaceId',
    loadComponent: () =>
      import('./workspace-shell').then((module) => module.WorkspaceShell),
    children: [
      {
        id: 'workspace.invoices',
        path: 'invoices',
        loadChildren: () =>
          import('./invoices/invoice.routes').then((module) => module.invoiceRoutes),
      },
    ],
  },
  {
    id: 'app.notFound',
    path: '**',
    status: 404,
    loadComponent: () => import('./not-found').then((module) => module.NotFound),
  },
]);
```

```ts
// invoices/invoice.routes.ts
import { defineRoutes } from '@joinbud/router';
import { InvoiceDraftService } from './invoice-draft';
import { invoiceQuery } from './invoice-query';
import { canReadInvoice, confirmInvoiceLeave } from './guards';
import { resolveInvoice, resolveItems } from './resolvers';

/** Declares descendants of the invoice mount, without repeating its prefix. */
export const invoiceRoutes = defineRoutes([
  {
    id: 'invoice.editor',
    path: ':invoiceId',
    query: invoiceQuery,
    providers: [InvoiceDraftService],
    canActivate: [canReadInvoice],
    canDeactivate: [confirmInvoiceLeave],
    resolve: { invoice: resolveInvoice },
    loadComponent: () =>
      import('./invoice-editor').then((module) => module.InvoiceEditor),
    children: [
      {
        id: 'invoice.summary',
        path: '',
        pathMatch: 'full',
        loadComponent: () =>
          import('./invoice-summary').then((module) => module.InvoiceSummary),
      },
      {
        id: 'invoice.items',
        path: 'items',
        query: invoiceQuery,
        resolve: { items: resolveItems },
        loadComponent: () =>
          import('./invoice-items').then((module) => module.InvoiceItems),
      },
      {
        id: 'invoice.history',
        path: 'history',
        outlet: 'inspector',
        loadComponent: () =>
          import('./invoice-history').then((module) => module.InvoiceHistory),
      },
    ],
  },
  {
    id: 'invoices.notFound',
    path: '**',
    status: 404,
    loadComponent: () =>
      import('./invoice-not-found').then((module) => module.InvoiceNotFound),
  },
]);
```

`invoice.items` has the effective primary path `/workspaces/:workspaceId/invoices/:invoiceId/items`. Its parameters include both `workspaceId` and `invoiceId`. The history route instead targets the editor's inspector branch; its auxiliary URL follows the grammar gate below. Keep feature implementation imports in the lazy feature module. An eager root import of a large service graph can defeat a desired lazy boundary even if the page component uses `import()`.

### 8A.4 Recognition, wildcards and parameter boundaries

**ROUTE-06 — Complete matching and outcomes:** The initial matching policy is declaration order within each sibling/outlet list, selecting the first eligible branch that completely consumes the relevant URL branch. A matched prefix with unmatched descendants is not a completed match. Place conflicting static paths before parameterized ones and `**` last; diagnose obviously shadowed declarations. `**` consumes the remaining segments in its own scope. A feature wildcard and an application wildcard are distinct. A declared wildcard may carry an explicit not-found status; its component's filename does not determine HTTP behavior. Its ID remains available for diagnostics but is excluded from ordinary typed targets unless a remainder-path contract is declared [S50].

Keep outcomes distinct: unmatched URL; unknown route ID; invalid parameter/query input; guard rejection; resolver-level missing resource; import failure; cancellation; and unexpected error. An unknown statically supplied ID is a type error, and a dynamic unknown ID is a runtime diagnostic. Neither silently becomes wildcard navigation. `canMatch: false` may consider another candidate; `canActivate: false` cancels the proposed navigation. A valid invoice URL whose record is missing produces a resolver not-found result, not another recognition pass through arbitrary wildcard candidates.

**ROUTE-07 — Effective path parameters:** Compose required parameter names from the complete parent/lazy-child path. Parameters are decoded strings by default; names such as `invoiceId` do not imply numeric conversion. Reject ambiguous parameter-name shadowing along one branch in the initial implementation. Parameters from sibling named outlets MUST NOT be merged into each other. Supported custom matchers or transformed parameter codecs must declare their input/output contracts; unknown matcher code cannot receive fabricated static inference. Validate untrusted URL values at runtime, including encoding and malformed-input handling, using the same semantics in browser and server [S59].

### 8A.5 Query codecs and immutable route snapshots

**ROUTE-08 — Three query representations:** Distinguish raw URL values, typed navigation input, and validated snapshot output. Path patterns and route IDs cannot reveal query keys or types. A query codec MUST define decoding, validation, encoding, defaults, optional/required inputs, repeated-key handling and invalid-input behavior. Standard Schema provides validation and input/output typing, but does not reverse arbitrary transforms or specify URL serialization [S11]. Schema coercion from `unknown` must not widen the typed navigation API to accept arbitrary unknown values.

```ts
// invoices/invoice-query.ts
import { defineQuery, query } from '@joinbud/router';

/** Defines URL conversion and defaults for the invoice query fields. */
export const invoiceQuery = defineQuery({
  view: query.enum(['full', 'compact'], { default: 'full' }),
  page: query.integer({ min: 1, default: 1 }),
});

/** Values application navigation may supply. */
export interface InvoiceQueryInput {
  /** Optional display mode; omission applies the codec's full-view default. */
  readonly view?: 'full' | 'compact';
  /** Optional positive page number; omission selects the first page. */
  readonly page?: number;
}

/** Values exposed after parsing and validating a URL. */
export interface InvoiceQuery {
  /** Validated display mode after defaults have been applied. */
  readonly view: 'full' | 'compact';
  /** Validated positive page number after defaults have been applied. */
  readonly page: number;
}
```

These helpers must supply actual codecs. For this example, an omitted view becomes `full`, an omitted page becomes `1`, invalid enum values fail validation, and an integer must be finite, safe and within the declared range. Repeated scalar keys are errors. Array fields require an explicit repeated-value codec; do not collapse them through a plain-object conversion. Navigation encodes typed values into URL strings, while parsing decodes URL strings into the validated output type. Explicit schemas may refine these rules, with round-trip fixtures for supported values.

**ROUTE-09 — Query ownership and snapshots:** The query string belongs to the whole URL. Each route gets its declared parsed view and a read-oriented raw query accessor supporting repeated values. The example reuses one codec on the editor and items routes; it does not infer query inheritance from their IDs. Preserve unknown URL keys in the raw view while excluding them from the typed view. Incompatible active-route interpretations of the same key must be diagnosed or rejected; independent outlet-specific fields should use declared namespaces. An absolute ID navigation replaces the query with supplied values by default; an explicit relative/outlet patch preserves unmodified raw keys by default. Provide typed replace/merge and explicit key-removal operations; do not overload null, omission and deletion ambiguously.

Guard/resolver snapshots are immutable for their navigation generation. An asynchronous callback must not observe its invoice ID changing because another navigation began. React route hooks observe accepted committed state through the existing subscription contract. Retained service instances continue seeing committed state until the candidate is accepted; callbacks pass candidate values explicitly rather than mutating an ancestor's live route state during preparation.

### 8A.6 Application-specific generated types and IntelliSense

**ROUTE-10 — Generated application contract:** Generate route types from the configured application graph, including supported lazy definitions and independent query-contract modules. The result MUST be scoped to one application/router type contract, not a global registry that silently merges unrelated applications. Generate stable IDs, composed parameters, query input/output relationships, outlet metadata and source mappings. Rust discovers the supported syntax and module graph; compatible TypeScript semantic tooling resolves TS/schema types and checks declarations [S49]. Basic completion must work through ordinary generated TypeScript modules/declarations and the editor's TypeScript service, without requiring a proprietary editor plugin [S62].

The required Phase 1 Joinbud LSP adds framework-specific editing features while preserving this portable baseline. LSP-08 defines when an unsaved route edit becomes visible to the host TypeScript contract; a private analysis result is not proof that generated editor types have updated.

```ts
/** Parameters inherited from the workspace route. */
export interface WorkspaceParams {
  /** Decoded workspace key contributed by the ancestor route. */
  readonly workspaceId: string;
}

/** Effective parameters for the mounted invoice editor and its descendants. */
export interface InvoiceParams extends WorkspaceParams {
  /** Decoded invoice key contributed by the editor route. */
  readonly invoiceId: string;
}

/** Simplified generated map; the real file inventories all supported targets. */
export interface AppRouteMap {
  'invoice.editor': {
    params: InvoiceParams;
    queryInput: InvoiceQueryInput;
    query: InvoiceQuery;
    outlet: 'primary';
  };
  'invoice.items': {
    params: InvoiceParams;
    queryInput: InvoiceQueryInput;
    query: InvoiceQuery;
    outlet: 'primary';
  };
}

/** Correlates each illustrated ID with its own parameter/query contract. */
export type IllustratedTarget = {
  [Id in keyof AppRouteMap]: {
    routeId: Id;
    params: AppRouteMap[Id]['params'];
    query?: AppRouteMap[Id]['queryInput'];
  };
}[keyof AppRouteMap];
```

The actual generator conditionally requires/omits parameters and queries for parameterless targets, required query fields and defaulted fields. It must not combine an arbitrary ID union with an unrelated union of all parameter objects. App-bound `CanActivateFn<Id>`, `CanDeactivateFn<Id>` and `ResolveFn<Id, Result>` aliases come from the generated application module. They must not pretend that a generic library package inherently knows every application's routes. Literal and mapped type relationships support the required association, but the implementation must prove it with positive and negative fixtures [S56, S57].

**ROUTE-11 — Bootstrap and generation coherence:** Generate the initial contract during scaffold/typegen startup and regenerate it on relevant route, mount or codec edits. Provide a noninteractive CLI command usable before type checking and in CI. Do not introduce a permissive `string`/`any` stub when generation fails. Avoid circular inference such as deriving the entire map from an `appRoutes` type whose guard signatures already import that map. Discover IDs/path syntax independently and refer to small contract modules; type-check callback implementations afterward. Build client/server manifests and declarations from one generation and detect stale output. Keep old successful runtime output usable during a failed development generation while visibly reporting failure; do not present stale types as current success.

### Figure R1 — One route graph produces runtime and editor contracts

```mermaid
flowchart TD
  Root["Application route entry"] --> Graph["Route and contract analysis"]
  Lazy["Referenced lazy route files"] --> Graph
  Query["Independent query contracts"] --> Graph
  Graph --> Types["Generated application types"]
  Graph --> Manifest["Target-specific route manifests"]
  Types --> Editor["Editor and TypeScript checks"]
  Manifest --> Runtime["Router and preserved lazy imports"]
```

Generation does not make an arbitrary runtime route statically knowable. A plugin/CMS route loaded after build must supply a declared compatible contract or use a clearly separated runtime-validated path. Test literal-ID suggestions, parameter/query property completion, required inherited parameters, invalid literals, callback-context types and path changes across a lazy mount. Do not claim these editor results merely because `.d.ts` output exists.

### 8A.7 Navigation targets and owner inference

**ROUTE-12 — Concise typed navigation:** Ordinary absolute navigation MUST accept an ID and its required parameters/query without forcing an owner or manually repeated outlet name. The manifest supplies ancestry and placement. An explicit owner is required only for genuine instance ambiguity or relative/multi-outlet updates. A typed target to a not-yet-active branch constructs the required ancestor/default state under the URL-tree contract; it must not borrow an unrelated active parent's injector. Reject incompatible owner/target combinations. Keep arbitrary URL navigation in a distinct runtime-validated entry point, so a broad string overload cannot erase typed-target checking.

```ts
await router.navigate({
  routeId: 'invoice.items',
  params: { workspaceId: 'acme', invoiceId: 'INV-101' },
  query: { view: 'compact', page: 2 },
});
```

This targets `/workspaces/acme/invoices/INV-101/items` with the encoded query. The editor should diagnose a misspelled ID, missing workspace ID, an invoice ID of the wrong declared type, an unsupported view and parameters belonging to another route. Parameter values are encoded by the router; developers must not manually concatenate untrusted values into URL syntax. IDs intended only for diagnostics, such as an unparameterized wildcard, are not automatically valid navigation targets.

### 8A.8 Nested outlets, namespaces and the canonical URL model

**ROUTE-13 — Owner-scoped outlets:** The default outlet name is `primary`. Identify a named outlet by router root, owning route instance and local outlet name; the name is not a global DOM identifier. Each outlet hosts one active branch, and several named outlets may host simultaneous branches. Every branch can contain further children/outlets. Supply the appropriate inherited DI ownership without merging sibling instances. Detect duplicate live placements in one owner, invalid names and a required active branch with no valid outlet. Conditional React placement needs runtime diagnostics in addition to bounded static checks; the compiler cannot prove arbitrary JSX behavior [S54].

```tsx
import { RouterOutlet } from '@joinbud/react/router';

/** Places the invoice's primary child and optional supporting panel. */
export function InvoiceEditor() {
  return (
    <section>
      <main>
        <RouterOutlet />
      </main>
      <aside>
        <RouterOutlet name="inspector" />
      </aside>
    </section>
  );
}
```

An invoice and a customer feature may each use `inspector` without collision. An explicit instance reference selects the intended existing owner when two editors coexist. Closing one branch must not dispose a sibling's services. Define empty/default branch behavior, focus restoration, and the accessible relationship between a modal outlet and its primary content.

**ROUTE-14 — URL-tree grammar gate:** Adopt an Angular-inspired auxiliary URL-tree model for shareable outlet branches [S55]. Every advertised deep-linkable state MUST be reconstructable from the URL on direct entry, refresh, SSR and browser history traversal. Iteration **1.R0 MUST approve the exact grammar before router-core implementation**: delimiters, escaping, normalization, canonical ordering, base paths, empty/pathless owner disambiguation, repeated/nested outlet names, fragments, malformed-input rules and stable owner addressing. Ship parse/serialize property tests and adversarial fixtures as part of that gate. A notation such as `/workspaces/acme/invoices/(INV-101/items//inspector:history)` is illustrative only until this ADR; it is not the accepted parser specification.

Absolute URLs describe complete branch state. Partial navigation commands explicitly preserve, clear or replace branches of a selected owner; omitted branches cannot mean an unspecified mixture of URL defaults and remembered screen state. Multi-outlet changes are accepted together or rejected together. Browser history state may support restoration metadata but cannot be the sole source of shareable branch identity. Next-style parallel slots have different refresh/default semantics; familiar file naming does not silently import those semantics into Joinbud [S61].

### 8A.9 Functional guards and stage-specific context

**ROUTE-15 — Context and dependency visibility:** All guards and resolvers are functional callbacks. Their parameters/query snapshots and injector must correspond to their execution stage. Do not invoke React hooks in a guard or resolver. Synchronous `inject()` follows DI-10; capture dependencies before awaiting or use the explicit injector afterward. A `canMatch` callback sees only candidate/ancestor information recognized so far, not guessed parameters from unloaded descendants. Parent factories keep owner-context resolution under DI-03.

| Callback | Snapshot and injector contract |
| --- | --- |
| `canMatch` | Candidate match context and providers available at that matching boundary; raw query plus already validated declared fields. |
| `canActivate` | `context.route` is the candidate route; injector is its provisional or retained owner context. |
| `canActivateChild` | Explicit affected-child snapshot plus declaring ancestor context; resolve the policy's dependencies from the declaring ancestor injector. |
| Resolver | Candidate `context.route`, approved completed parent resolver data, and the candidate route's owner context. |
| `canDeactivate` | `context.current` and injector refer to the committed route being left; `context.to` describes the desired destination. |
| React route hook | Accepted route values and committed owner; pending target state is exposed separately. |

Each operation receives `context.abortSignal: AbortSignal`, not an ambiguously named reactive `signal`. It describes cancellation, not URL values, form data or the user's decision [S58]. Use separately typed enter/resolve/leave interfaces and generated application-bound callback types. An activation guard cannot read a resolver result that has not run. A retained service receives candidate values as explicit arguments until accepted publication; do not overwrite its committed route context to prepare another screen.

**ROUTE-16 — Guard results and order:** Support synchronous or promised allow/deny/redirect results. `canMatch: false` rejects a candidate; activation/leave denial cancels the proposed navigation. Redirects return a typed redirect description instead of imperatively navigating and returning false. Bound redirects and detect cycles. Evaluate applicable leave guards deepest-first against exiting or identity-replaced committed owners, then applicable access policies outer-to-inner. For each affected descendant, run inherited child policies in ancestor order before its own activation checks. Within a Joinbud guard list, await guards sequentially and stop on the first denial/redirect/error. This is a deliberate Joinbud contract; current Angular asynchronous arrays can run concurrently with declaration-order result priority [S51]. Server/client execution lanes below preserve their documented applicable ordering rather than relying on cross-runtime side effects.

A preliminary match check can avoid a lazy import only when the check and its required dependencies are already available. Guard checks are ordinarily reads. They must not discard drafts or perform mutations that cancellation would need to undo. Client navigation guards do not establish server authorization; server data handlers run their own authoritative applicable checks on direct requests [S51].

### 8A.10 Explicit leave confirmation and cancellation

**ROUTE-17 — Form leave contract:** A React leave guard MUST consult the current route-owned form/service or an explicitly registered leave handler; it must not require an Angular-style component instance. Replace unexplained methods such as `draft.requestLeave()` with a documented application contract. Confirmation grants permission to continue evaluating navigation, not permission to immediately destroy a draft. Preserve draft state until the whole navigation is accepted and the ownership lifecycle releases it.

```ts
import { token } from '@joinbud/di';
import type { CanDeactivateFn } from '../../.joinbud/route-types';
import { InvoiceDraftService } from './invoice-draft';

/** Public state supplied by the current invoice draft descriptor. */
export interface InvoiceDraft {
  /** Reads the aggregate dirty state of the nested form. */
  dirty(): boolean;
}

/** Inputs for one cancellable leave-confirmation operation. */
export interface ConfirmLeaveOptions {
  /** Plain text explaining the pending navigation decision. */
  readonly message: string;
  /** Cancels this dialog operation when its navigation is abandoned. */
  readonly abortSignal: AbortSignal;
}

/** Application-provided asynchronous confirmation UI. */
export interface LeaveConfirmation {
  /** Returns true for Leave; false for Stay, dismissal or cancellation. */
  confirm(options: ConfirmLeaveOptions): Promise<boolean>;
}

/** Runtime identity; the interface alone cannot identify a DI dependency. */
export const LEAVE_CONFIRMATION =
  token<LeaveConfirmation>('LeaveConfirmation');

/** Protects the current invoice's draft without discarding it prematurely. */
export const confirmInvoiceLeave:
  CanDeactivateFn<'invoice.editor'> = async (context) => {
    if (context.abortSignal.aborted) return false;
    const draft = context.injector.get(InvoiceDraftService);
    if (!draft.dirty()) return true;

    const confirmation = context.injector.get(LEAVE_CONFIRMATION);
    const allowed = await confirmation.confirm({
      message:
        `Leave invoice ${context.current.params.invoiceId} ` +
        'with unsaved changes?',
      abortSignal: context.abortSignal,
    });

    return !context.abortSignal.aborted && allowed;
  };
```

The enclosing fixture must register a real browser provider for `LEAVE_CONFIRMATION` and an `InvoiceDraftService` whose public value satisfies the illustrated contract. The confirmation provider checks an already-aborted signal, listens while its own dialog is open, closes that operation's dialog on abort, settles once, and removes listeners on every settlement path. Cancellation resolves false rather than leaving a promise pending. Do not close whichever unrelated dialog happens to be globally current. An ordinary synchronous `window.confirm()` is not equivalent to this cancellable asynchronous contract. Initial SSR does not display browser leave dialogs.

### 8A.11 Candidate navigation, scopes and history

**ROUTE-18 — Staged navigation ownership:** Give every attempt an identity and cancellation controller. Recognize candidate branches; compare them with committed branches; perform leave/access checks; obtain required data and component modules; then publish one coherent accepted route snapshot if the attempt is still current. New route providers and resources remain provisional until accepted ownership. Guard/resolver I/O is explicitly owned by that attempt; construction remains pure, and the permission to perform a required fetch does not activate persistent browser subscriptions. Reused ancestor instances retain their committed state during preparation. New route-owned external effects activate only under the validated React commit or explicit server-operation ownership contracts from sections 6 and 8 [S01–S03]. Redirect, rejection, failure and supersession release provisional work without destroying the displayed route.

### Figure R2 — Candidate navigation cannot partially activate outlets

```mermaid
flowchart TD
  Start["Navigation attempt"] --> Match["Recognize and stage scopes"]
  Match --> Guards{"Applicable checks pass?"}
  Guards -- No --> Reject["Cancel or redirect"]
  Guards -- Yes --> Load["Resolve required data and load code"]
  Load --> Ready{"Still current and ready?"}
  Ready -- No --> Release["Release provisional work"]
  Ready -- Yes --> Publish["Publish accepted snapshot"]
  Publish --> Commit["React adopts outlets and owners"]
  Commit --> Retire["Release exited owners safely"]
  Reject --> Release
```

This is coordinated lifecycle publication, not a claim that history, network work and React DOM updates form one atomic browser transaction. Retire old scopes only when no mounted/suspended owner still needs them. Strict Mode rehearsal, abandoned renders and delayed hydration must not permanently dispose an instance that a valid owner will reuse. A notification caused by routing can render ancestor/router consumers; selective signal subscriptions do not guarantee a single leaf render or automatically nonblocking transitions [S01–S03].

**ROUTE-19 — Cancellation and browser history:** Propagate `abortSignal` to cooperating fetch/dialog/resource operations and also verify navigation generation before accepting completions. Ordinary promises and dynamic imports are not universally cancellable; stale completion must not activate an obsolete scope. Cancellation does not roll back a completed server mutation. The history adapter MUST track owned entry keys/indices, handle push/replace/POP, and restore the committed entry after a rejected controlled POP without causing an event loop. Do not guess an index for an unknown/foreign entry; specify a tested safe handoff/error policy. Reload/tab closure uses a separate browser-unload policy and cannot be represented as an asynchronous SPA confirmation guarantee [S60].

Restore scroll, focus and fragments under an explicit accepted-navigation policy, including closing auxiliary/modal branches and returning from a cancelled navigation. Preserve native modified-click, new-tab and external-link behavior in the Link adapter. Prefetch is not navigation: it cannot run leave dialogs, publish active route state, start page effects or issue mutations. Authorized read-prefetch requires an explicit cache namespace, invalidation policy and ownership; speculative loading never proves a future guard will pass.

### 8A.12 Resolvers, resources and rerun policy

**ROUTE-20 — Data dependencies:** Distinguish static `data`, critical `resolve` data that blocks activation, and noncritical route-owned resources. Run critical resolvers only after applicable access checks succeed. The baseline resolves parent-before-child, exposing completed parent data to child resolvers; independent entries at one level may run concurrently. Declare dependency cycles and invalid cross-execution dependencies as errors. A future explicit dependency graph may reduce waterfalls, but must not silently parallelize dependent work. Resolver failure/redirect/not-found results remain distinct from recognition failures [S52].

```ts
import type { ResolveFn } from '../../.joinbud/route-types';
import type { InvoiceItem } from './invoice-models';
import { InvoiceApiService } from './invoice-api';

/** Reads the candidate page using its validated URL values. */
export const resolveItems:
  ResolveFn<'invoice.items', InvoiceItem[]> = (context) => {
    const api = context.injector.get(InvoiceApiService);
    const { workspaceId, invoiceId } = context.route.params;
    const { page, view } = context.route.queryParams;
    return api.listItems({
      workspaceId,
      invoiceId,
      page,
      view,
      signal: context.abortSignal,
    });
  };
```

**ROUTE-21 — Revalidation and state authority:** Default to rerunning applicable access checks and critical resolvers when an effective path parameter or a declared parsed query value changes, and on explicit revalidation. Entering/exiting or replacing an owner always invokes its relevant policies. Unknown query keys and fragment-only changes do not refetch declared data by default. A per-route override must document its dependency keys and be tested against stale authorization/data. Session or permission changes trigger an explicit invalidation/revalidation policy; guards do not rerun indiscriminately for every signal write. Leave checks run when leaving/replacing an owner; query changes within an unchanged editor do not automatically discard its draft.

Choose one authority for each data set. A resolver may seed a draft/resource, but router and resource caches must not independently refetch and overwrite the same entity without an invalidation/reconciliation contract. Cache keys include relevant tenant/user/request identity, route/entity, query and schema/build versions. Request-local server defaults prevent cross-user state leakage. New server data must not replace dirty form values silently; use the previously specified pristine replacement, keyed reconciliation or explicit reset policies. Derived values recompute from accepted source revisions.

### 8A.13 Server requests, execution lanes and hydration

**ROUTE-22 — Server navigation/data protocol:** A full-stack routing host MUST implement both initial document requests and later navigation/data requests. Declare callbacks as shared, server-only or client-only, and generate target-specific manifests. Browser code receives approved opaque references/stubs for server execution, never server function implementations or arbitrary module lookup access. The handler validates the requested route/parameters/query against its own current manifest, creates a fresh request-owned injector, runs authoritative applicable checks even on a direct forged request, and returns approved data, redirects or typed failures. A successful browser guard or client-supplied resolved value never substitutes for this work.

For the initial full-stack contract, browser navigation runs client/shared navigation preconditions after leave checks; the server request then runs shared/server access checks in its own ordered lane before shared/server critical resolution. Client-only critical work follows the approved server response. Lists are sequential within each applicable lane; do not rely on side effects crossing runtimes or on a filtered-out guard to initialize another guard. Shared checks may run in both environments because the server independently authorizes its request. Reject a server resolver dependency on a client-only parent result unless an explicit validated input protocol supplies it; the server cannot trust an arbitrary client result as resolved parent data.

Phase 1 full-stack recognition is deliberately bounded: `canMatch` and custom matchers in a browser-navigable graph must be shared callbacks with dependencies valid in both hosts. A client-only or server-only recognition callback in that graph is an unsupported-configuration diagnostic; lane-specific access guards remain supported. Each navigation/data request supplies its expected canonical route/outlet plan and manifest generation as an expectation, never authorization. The server independently recognizes and validates the URL, then compares its plan before critical resolution. If shared recognition disagrees because session/feature state changed, return a typed `route-match-conflict` without resolving or publishing the different branch. The browser discards candidate work, retains its committed state/drafts, and never splices previous guard approvals or data into the server-selected branch. No automatic same-URL retry is allowed. ADR 16 must define an explicit bounded refresh/revalidation or document-navigation recovery; any future transparent rematch requires a new attempt and all applicable checks for the new plan. Initial document SSR has no browser-proposed plan to compare; it uses the independently accepted server plan and transfers that same plan for initial hydration.

In a browser-only host, shared/client callbacks execute locally and server-only callbacks require a configured endpoint or a clear unsupported-configuration error. In a full-stack host, shared/server critical results are produced once by that server pipeline and transferred; do not rerun them automatically during hydration. Critical client-only data or a client-only entry guard requiring a pre-display decision on an initially server-rendered branch requires an explicitly declared matching fallback boundary, or a configuration error. Server HTML and the initial client snapshot must render that same fallback; post-hydration entry-guard revalidation is a separate new navigation and cannot rewrite the initial hydration snapshot. Browser-only UX checks cannot be the sole access requirement for SSR-visible protected content. This bounded lane model must be represented in callback types, documentation and fixtures before claiming equivalent behavior across hosts.

Responses identify the route manifest/build generation, navigation/request identity, relevant scope identities and payload codec versions. The client rejects incompatible or stale results; it does not publish half of a different generation. Do not replay mutations while recovering from a stale generation. Keep request-scoped caches and services alive through owned work and release them on completion, failure or abort.

**ROUTE-23 — SSR and hydration contract:** Use the same accepted URL grammar, route identities, matching and query semantics in browser and server. Decide authentication failures, redirects and other status-critical outcomes before flushing headers. Later streaming failures follow the host's tested stream/error policy rather than pretending an already-sent status can be rewritten. Transfer approved values, stable outlet/scope identities and immutable hydration snapshots, never closures, injectors, subscriptions or the mutable routing graph [S05, S06]. Restore matching initial snapshots before dependent client publication, retaining them for delayed boundaries under SSR-06. Server and browser code share definitions only where safe; each request has an isolated mutable root.

### Figure R3 — Initial SSR and later server data navigation

```mermaid
sequenceDiagram
  participant Browser
  participant Server as Routing server
  participant Scope as Request scope
  participant Render as React renderer
  Browser->>Server: Request document URL
  Server->>Scope: Validate target and run server checks/data
  Scope-->>Server: Accepted route and approved snapshot
  Server->>Render: Render with request-owned state
  Render-->>Browser: HTML and matching hydration payload
  Server->>Scope: Release after stream finish, failure or abort
  Browser->>Server: Later navigation/data request
  Server->>Scope: Create fresh scope and authorize request
  Scope-->>Browser: Versioned data, redirect or failure
  Server->>Scope: Release completed request work
```

Vite SSR does not itself provide this application protocol. An implementation must test Bun and Node hosts according to their advertised support. File conventions and a custom HTML router do not implement RSC; the separate host selection and adapter gates in section 12.4 remain mandatory [S07, S08]. Route-specific server dependencies and optional later native compute must remain absent from client artifacts when not reachable in the client target.

### 8A.14 File conventions, HMR and release discipline

**ROUTE-24 — Optional file authoring and development generations:** Provide a bounded Phase 1 file-convention module after explicit-route semantics are stable. It may recognize page/layout files, companion route metadata and named-outlet directories, but MUST generate the same route model, guard/DI rules, manifest and URL semantics. Explicit and discovered definitions cannot become independent fallback routers. Diagnose duplicate IDs/path-outlet collisions and define deterministic composition. The file module does not invent authorization policies from filenames. Metadata may reference independent providers, codecs, guards and resolvers under the same static-analysis limits.

Route edits participate in HMR generation management. Preserve compatible active state deliberately; removed routes, changed IDs, incompatible query codecs and changed business identity require explicit reconciliation or reset. Failed generation retains the last good running state with a visible diagnostic. Never swap a route manifest without its matching declarations and lazy references. Cancel obsolete pending navigations and prevent old resolver/import completions from publishing into the new generation. Preserve native lazy boundaries while updating route discovery/type outputs; a comment-only edit follows the existing actual-dependency cache rules.

**ROUTE-25 — Observable correctness and release gates:** Document route/context interfaces, codec input/output behavior, guard order, cancellation, outlet placement, status handling and lifecycle invariants under DOC-01–DOC-07 and QUAL-01–QUAL-08. Fumadocs must expose root-plus-lazy examples, generated-type usage, raw/typed query distinctions, explicit confirmation providers, wildcard outcomes, SSR and named-outlet deep links. Include contextual and negative fixtures rather than unverified claims of runtime correctness. Inspect the dependency graph and emitted assets to prove router isolation and Phase 1 no-WASM boundaries.

The routing acceptance suite must cover supported grammar round trips, encoded values, pathless/nested owner disambiguation, duplicate IDs, inherited parameters, query defaults/repetitions, IntelliSense/type failures, direct deep links, named-outlet closing and refresh, guard redirects/denials, lazy failures, resolver errors, superseded navigation, controlled POP rejection, dirty-form preservation, multiple roots, Strict Mode and concurrent SSR/delayed hydration. Record diagnostics by route ID, owner and navigation generation without exposing sensitive query values by default. Benchmark equivalent routing work, including matching, critical-data latency, lazy waterfalls, retained scope memory and SSR/hydration; neither Rust tooling nor a custom router establishes a speedup without measurements. Release only when the routing track and its applicable acceptance cases are satisfied.

## 9. Resources, stores and interoperability

### 9.1 Resource contract

**RES-01:** `resource({ params, loader, policy? })` provides typed status, value, error, refresh and cancellation. Parameter reads are synchronously tracked; the loader executes outside React render in an active owner or explicit server preload path. Resource construction must not begin a fetch from a speculative render.

```ts
const results = resource({
  params: () => ({ search: search(), page: page() }),
  loader: ({ params, abortSignal }) =>
    api.search(params, { signal: abortSignal }),
});
```

| ID | Requirement |
| --- | --- |
| RES-02 | States include idle, loading, success, refreshing, error and cancelled. Define whether refreshing keeps a previous value; do not display stale data as a new success. |
| RES-03 | Each run records parameter revision, owner and operation generation. Obsolete results cannot overwrite newer state even when physical abort fails. |
| RES-04 | Cache/deduplication is opt-in with a stable explicit key, scope and freshness policy. Avoid implicit cross-tenant sharing. |
| RES-05 | Retry has bounded attempts/backoff and cancellation; no infinite retry default. Debounce/throttle are separately configured policies. |
| RES-06 | Server preloads can seed compatible client resources through explicit transfer keys and version/freshness checks. |
| RES-07 | Mutations use actions/commands with explicit idempotency semantics, not automatically replayed resources. |
| RES-08 | Basic loading-state rendering is first-class. Suspense is an adapter capability with documented limitations; do not recommend suspending directly from arbitrary changing external-store values [S03]. |

### 9.2 Stores and collections

`store()` is a structured facade over the same signal engine, not a second reactive runtime. Support readonly public state, batched patch/actions, derived values and optional normalized entities. Top-level module state is allowed only for explicitly application-global client state; SSR examples use scoped factories.

Reactive maps/sets must distinguish key, membership, size and iteration subscriptions. Updating key A must not publish a changed selected value for key B. Object/array collection helpers use explicit mutations and documented structural sharing; ordinary nested object mutation is not observed magically. Expose small independently importable helpers before considering proxies.

### 9.3 HTTP and observable integration

HTTP support is an optional adapter over standard fetch, with typed response handling, abort, interceptors and SSR-safe request context. Credentials are not serialized into hydration state. Do not build an entire query-cache framework before the base resource lifecycle works.

Router resolvers and route resources follow one declared data-authority/revalidation policy. Required navigation results are staged in the candidate snapshot; background resources have separate ownership. Shared fetch deduplication must not let cancellation of one navigation abort another valid consumer. Session/tenant/entity/query/codec versions belong in applicable cache keys. Resolvers do not automatically overwrite dirty forms or turn a mutation into a replayable read. See ROUTE-18–ROUTE-21.

`toSignal(observable, { initialValue, owner })` and `toObservable(signal, { owner })` must define initial values, emission scheduling, completion, errors and disposal. RxJS is an optional peer for its dedicated adapter. Signal snapshots can coalesce intermediate writes; they are not an audit log. Event-stream `merge` remains in the observable domain.

## 10. Recursive Signal Forms

### 10.1 Form model and runtime shape

The form engine is a typed recursive document tree. All nodes use the same signal and lifetime machinery. It must support arbitrary practical nesting, bounded by configurable depth/node limits and TypeScript recursion limits; do not advertise mathematically unlimited depth.

| Node | Meaning | Example |
| --- | --- | --- |
| `field<T>()` | One atomic value, including an array/object if desired | Multi-select tags as `string[]`. |
| `group({...})` | Named child nodes | Customer with nested billing address. |
| `array(itemShape)` | Dynamic ordered collection of child nodes | Invoice items, each with a nested tax array. |
| `record(valueShape)` | Dynamic named-key children | Custom attributes. |
| `tuple([...])` | Fixed heterogeneous child positions | Coordinates or fixed schema tuples. |
| `subform(definition)` | Reusable structure instantiated with independent state | Billing and shipping address. |
| Optional/variant branch | Explicit presence/discriminant and shape policy | Individual versus company details. |

An array can contain atomic fields, groups, or other arrays. A group's field can itself be an atomic object rather than child controls. The runtime needs an explicit item/branch shape for empty arrays, null groups and unions. It cannot recover erased TS types, and Standard Schema alone does not provide a universal structure-inspection interface [S11].

**FORM-01:** Canonical v1 construction is `form({ initialValue, structure, schema?, ... })`. The form owns its editable state. `initialValue` is a factory returning independent data. Automatic structure inference may handle unambiguous nonempty values; explicit structure overrides are required for ambiguous cases.

An optional controlled external-model adapter may be added, but it must identify one authoritative writer and use revision-aware synchronization. Two writable stores connected by reciprocal effects are prohibited. This refines the earlier shorthand `form(modelSignal)` without changing the user's signal-driven state requirement.

### 10.2 Complete nested example

The construction below belongs inside an editor-scoped service factory or another explicitly owned form factory. It is not a module-global SSR singleton; type/shape definitions may be shared, live form state may not.

```ts
import { array, field, form, group, record } from '@joinbud/forms';

/** Selects whether a discount value represents minor currency units or a percentage. */
type DiscountKind = 'fixed' | 'percent';

/** Tax entry belonging to one invoice line in this illustrative domain model. */
interface Tax {
  /** Application-defined tax identifier; the example validator requires a value. */
  code: string;
  /** Percentage points: 5 represents 5%; the example schema accepts 0 through 100. */
  rate: number;
}

/** Editable discount whose interpretation is selected by its kind. */
interface Discount {
  /** Interpretation of the numeric value, rather than a separate control type. */
  kind: DiscountKind;
  /** Minor currency units for fixed discounts or percentage points for percent. */
  value: number;
}

/** Address fields maintained as a nested form group. */
interface BillingAddress {
  /** City text entered by the user; no address lookup is implied. */
  city: string;
  /** Postal code kept as text to preserve leading zeroes and local formats. */
  postalCode: string;
}

/** Customer details owned by this invoice editing session. */
interface Customer {
  /** Customer display name; the example validator requires a value. */
  name: string;
  /** Independently addressable nested billing-address fields. */
  billingAddress: BillingAddress;
}

/** Editable invoice line; nested tax entries have independent form-node identities. */
interface Item {
  /** Application product identifier; an empty draft is allowed before validation. */
  productId: string;
  /** Ordered quantity; the domain schema decides allowed units and precision. */
  quantity: number;
  /** Unit amount in minor currency units; production rules must bound integer safety. */
  unitPriceMinor: number;
  /** Nested discount controls with a domain-defined validation policy. */
  discount: Discount;
  /** Dynamic tax rows; reordering must preserve their form metadata and identity. */
  taxes: Tax[];
}

/** Editable invoice value; the form descriptors define its runtime control structure. */
interface Invoice {
  /** Application invoice reference; the section 11.1 schema rejects an empty value. */
  invoiceNumber: string;
  /** Nested customer and address groups. */
  customer: Customer;
  /** Dynamic invoice lines with stable node identities independent of array index. */
  items: Item[];
  /** Labels edited as one atomic array-valued field in this form. */
  tags: string[];
  /** Contact strings edited through one control per array entry. */
  contacts: string[];
  /** Dynamic application metadata keys, each represented by a record child control. */
  metadata: Record<string, string>;
}

const invoice = form<Invoice>({
  initialValue: () => ({
    invoiceNumber: '',
    customer: { name: '', billingAddress: { city: '', postalCode: '' } },
    items: [],
    tags: [],
    contacts: [],
    metadata: {},
  }),
  structure: group({
    invoiceNumber: field<string>(),
    customer: group({
      name: field<string>(),
      billingAddress: group({
        city: field<string>(),
        postalCode: field<string>(),
      }),
    }),
    items: array(
      group({
        productId: field<string>(),
        quantity: field<number>(),
        unitPriceMinor: field<number>(),
        discount: group({
          kind: field<DiscountKind>(),
          value: field<number>(),
        }),
        taxes: array(group({ code: field<string>(), rate: field<number>() })),
      }),
    ),
    // The explicit descriptor keeps the array itself as one field value.
    tags: field<string[]>(),
    contacts: array(field<string>()),
    metadata: record(field<string>()),
  }),
});

const row = invoice.fields.items.append({
  productId: '',
  quantity: 1,
  unitPriceMinor: 0,
  discount: { kind: 'percent', value: 0 },
  taxes: [],
});
const tax = row.fields.taxes.append({ code: 'example', rate: 0 });
tax.fields.rate.setValue(5, { source: 'user' });
invoice.fields.customer.fields.billingAddress.fields.city.setValue('Surat', {
  source: 'program',
});
```

The example uses integer minor amounts only as an illustrative model. Production domain rules decide safe ranges, rounding and decimal representation; the form engine does not silently turn numbers into a financial arithmetic engine.

Use `.fields` for groups and `.at(index)` / `.controls()` for arrays. This prevents data names such as `value`, `errors`, `reset`, `length` or `constructor` from colliding with controller APIs. There is no required string-path API; an optional path resolver validates paths and treats keys safely.

### Figure 5 — Recursive form tree

```mermaid
flowchart TD
  Form["Invoice root"] --> Customer["Customer group"]
  Form --> Items["Items array"]
  Form --> Tags["Tags atomic array field"]
  Customer --> Address["Billing address group"]
  Address --> City["City field"]
  Items --> Item["Stable item group"]
  Item --> Quantity["Quantity field"]
  Item --> Discount["Discount subgroup"]
  Item --> Taxes["Taxes array"]
  Taxes --> Tax["Tax group"]
  Tax --> Rate["Rate field"]
```

### 10.3 Node state

| Signal / operation | Required meaning |
| --- | --- |
| `value()` | Current complete logical value, including disabled fields; immutable snapshot cached until relevant change. |
| `initialValue()` | The accepted baseline value. |
| `dirty()` | User-origin change or explicit dirty mark since reset, not automatically cleared by returning to initial value. |
| `modified()` | Current logical value/structure differs from baseline under the documented comparison. |
| `touched()` | Focus/blur interaction or explicit mark; parent aggregates descendant interaction. |
| `status()` | `unvalidated`, `pending`, `valid`, `invalid` or `disabled`, with explicit aggregate precedence. |
| `valid()` / `invalid()` | True only for the corresponding current status. Pending/unvalidated is not valid. |
| `errors()` | Issues attached to this node, with source and revision metadata. |
| `allErrors()` | Optional lazy subtree aggregation; avoid eagerly copying all descendant errors per leaf edit. |
| `pending()` | One or more current validations are outstanding. |
| `disabled()` | Interaction/participation policy, inherited from ancestor unless explicitly re-enabled by supported policy. |
| `readonly()` | Value editing blocked by bindings; validation still applies. |
| `hidden()` | UI visibility only; does not remove data, validation or authorization requirements. |
| `submitting()` | Root submission lifecycle. |

**FORM-02:** Aggregate status precedence is disabled for an entirely disabled node, then pending, then invalid, then unvalidated, then valid. Known issue messages may remain visible during revalidation but are tagged with their revision; they do not certify the current snapshot. Root structural and schema issues always contribute to root status.

**FORM-03:** Scalar edits mark only changed value nodes plus affected metadata/derived aggregates. A parent UI updates only if it subscribes to an aggregate that changes, subject to ordinary React parent rendering. A full-object schema can still perform full validation CPU work.

All imperative value/structural mutations accept a common `source: 'program' | 'user'` option, defaulting to `program`. DOM bindings and user-origin actions pass `user`. Both sources can change `modified`; only user-origin or explicit marks set `dirty` by default. `commitBaseline()` clears dirty by default, preserves touched by default, and resets modified to false for the accepted current revision. `reset()` clears both dirty and touched. Programmatic server-data replacement must explicitly choose whether to accept a new baseline; loading a value does not silently accept it as saved.

A node with no applicable validation rules is valid once its shape/value is initialized. A node with rules in blur/submit mode starts unvalidated until that mode runs; change-mode validation schedules after owner activation. Relevant edits invalidate the validation result for the new revision. The forms ADR must provide the transition table for disabled, re-enabled, pending, failed and superseded states before implementation.

**FORM-04:** Default `value()` includes disabled fields. A separate explicit `submissionValue(policy)` may filter them, but callers must provide a compatible schema for that filtered shape. Local validators may skip disabled nodes; a whole-model schema still sees and can reject their values. The API must document this distinction instead of guessing how to rewrite a user's schema.

### 10.4 Structural operations

| Operation | Identity and metadata behavior |
| --- | --- |
| `append`, `prepend`, `insert` | Create a fresh subtree and stable node IDs; return the node. Mark array structural dirtiness for user-origin calls. |
| `removeAt`, `remove(nodeId)` | Detach and dispose only that subtree; cancel/invalidate its jobs and detach subscriptions. |
| `move`, `swap` | Preserve node IDs, React keys, values, dirty/touched metadata and references; update positional paths and structure revision. |
| `replaceAt` | Dispose old subtree and create fresh identity by default. |
| `reconcile(values, { key })` | Explicit keyed reuse; duplicate/missing key rules are validated, not guessed from object reference equality. |
| `replaceAll` | Fresh identities by default; callers use reconcile when identity preservation is intended. |
| `clear` | Remove all current nodes and invalidate aggregate state once per batch. |
| `patchValue` | Partial named object update; arrays are replaced unless an explicit keyed/positional patch policy is supplied. |
| `setValue` | Strict complete value compatible with shape. |
| `reset` | Restore baseline values/structure and pristine/untouched state; cancel current jobs. The reset policy reuses surviving baseline node IDs and reconstructs missing baseline subtrees from the baseline snapshot. |
| `commitBaseline` | Accept current values and node topology as the new baseline after successful save; no persistence by itself. |
| `snapshot` / `restore` | Versioned values, structure and permitted metadata; validators/functions/opaque handles excluded. |

`rollback()` may be an alias for reset-to-baseline; it is not transaction rollback of external side effects. `getChanges()` is optional after the baseline model is correct; output must distinguish array movement from replacement and avoid index-only patches that can target the wrong item.

A node handle is bound to logical ID **and lifetime generation**, not an ID lookup that can silently retarget. Once disposed, value reads, mutations, validation and new subscriptions on that handle fail with `FORM_NODE_DISPOSED`; `id`, `isDisposed` and idempotent cleanup remain available. Reset may reconstruct the same logical baseline ID with a new generation. Old captured handles and async completions must never affect that new node. Internal cleanup suppresses its own obsolete publications before reaching the public stale-handle error path.

### Figure 6 — Identity survives removal and movement

```mermaid
flowchart TD
  Old["Before: A at 0, B at 1, C at 2"] --> Remove["Remove A"]
  Remove --> New["After: B at 0, C at 1"]
  Remove --> Dispose["Dispose A subtree and jobs"]
  New --> B["B keeps its node ID and touched state"]
  New --> C["C keeps its node ID and validation state"]
```

Every array node has an internal stable identity independent of both index and optional business ID. The SSR snapshot preserves IDs required for hydration. Generate new client nodes from a non-colliding post-hydration sequence; never create keys during render [S29].

### 10.5 React form composition

```tsx
function InvoiceRows({ items }: { items: InvoiceItemsNode }) {
  const controls = useSignalValue(items.controls);
  return controls.map((row) => <InvoiceRow key={row.id} row={row} />);
}
```

`InvoiceItemsNode` is inferred/exported from the form definition, not hand-maintained duplicate model typing. The example passes the callable `controls` signal to the hook; calling `items.controls()` outside a tracked render does not subscribe automatically.

Render logical nested groups as `fieldset`, sections or components within one native HTML form. Nested HTML `<form>` elements are not required or supported. Reusable subforms share a definition but have separate node/value/metadata instances. Scope each editing session to its feature/editor injector.

## 11. Validation, submission and field adapters

### 11.1 Standard Schema integration

**VAL-01:** Accept the Standard Schema validation contract for synchronous/asynchronous results and issue paths. Infer distinct input/output types. Zod must be covered by a fixture, but is not a dependency of basic forms. Standard Schema does not supply a universal form shape, field metadata, defaults, dependencies or cancellation API [S11, S12].

```ts
import * as z from 'zod';

const taxSchema = z.object({
  code: z.string().min(1),
  rate: z.number().min(0).max(100),
});
const itemSchema = z.object({
  productId: z.string().min(1),
  quantity: z.number().positive(),
  unitPriceMinor: z.number().int().nonnegative(),
  discount: z.object({
    kind: z.enum(['fixed', 'percent']),
    value: z.number().nonnegative(),
  }),
  taxes: z.array(taxSchema),
});
const invoiceSchema = z.object({
  invoiceNumber: z.string().min(1),
  customer: z.object({
    name: z.string().min(1),
    billingAddress: z.object({ city: z.string(), postalCode: z.string() }),
  }),
  items: z.array(itemSchema).min(1),
  tags: z.array(z.string()),
  contacts: z.array(z.string()),
  metadata: z.record(z.string(), z.string()),
});
// Supply schema: invoiceSchema in the form construction from section 10.
```

A schema transformation produces validated output for submission; it must not replace the user's editable input while typing. Empty or incomplete numeric strings, IME composition and formatting require a control adapter that separates display input from parsed model value. `Number('')` must not silently turn an empty required field into zero.

### 11.2 Validation levels and scheduling

| Level | Required cases |
| --- | --- |
| Field | Required, bounds, pattern, independent schema and async uniqueness checks. |
| Group | Password confirmation, mutually dependent values, discount constraints. |
| Array | Min/max items, duplicate products, cross-row constraints. |
| Root | Full schema, cross-group rules and server validation issues. |
| Dynamic | Conditional validators/shape branches and schema revision changes. |

**VAL-02:** Support change/blur/submit modes, explicit validate, debounced async checks and batched updates. Independent reactive validators track declared/read dependencies; full schema validation is opaque unless an optional adapter proves safe decomposition. Do not claim O(1) validation for arbitrary object schemas.

**VAL-03:** Normalize issues to `{ message, code?, source, nodeId?, path?, revision }`. Standard Schema may not supply a code; synthesize a stable generic source code without pretending it came from the vendor. Preserve root/group issues and paths that cannot be mapped.

**VAL-04:** Server errors have an explicit clearing policy: clear a field error on a relevant edit or retain until the next successful submission according to source policy. Do not silently erase server-wide errors when any unrelated field changes.

### 11.3 Stale async validation protection

Each validation run captures node identities, model revision, schema revision, structure revision and its owning generation. Positional paths returned by the schema refer to that captured snapshot. Map them through the captured identity map, then check whether the nodes and values are still applicable. Default on mismatch is discard/revalidate, never reattach to whoever currently occupies an old index.

### Figure 7 — Async validation after array changes

```mermaid
sequenceDiagram
  participant UI as Editor
  participant Form as Form engine
  participant V as Validator
  UI->>Form: Validate row B at index 1
  Form->>V: Snapshot and revision 7
  UI->>Form: Remove row A and move B
  Form->>Form: Advance structure revision
  V-->>Form: Issue for old index 1
  Form->>Form: Resolve captured identity and reject stale revision
  Form-->>UI: Keep current errors; schedule applicable validation
```

Aborting a request is best effort. Late results must be rejected even for a schema that has no abort support. Removed fields must not regain pending/error state after disposal.

Every validator job settles its own pending bookkeeping in a finally-equivalent path. Catch synchronous throws and rejected Promises; current failures produce a blocking system issue with source/revision, never success. Other validators continue. `validate()` returns a discriminated result for valid output, invalid issues, validation-system failure, cancellation or supersession; programming misuse can throw separately. Cancellation/timeout/disposal settles the owned job even if physical work continues. Obsolete rejections are suppressed like obsolete issue results, and cannot clear pending state belonging to a newer job. A current cancelled attempt leaves that revision unvalidated unless a replacement job is pending; a failed attempt remains non-submittable until successfully revalidated.

### 11.4 Submission contract

**VAL-05:** A submit attempt creates an immutable input snapshot, validates that revision, waits for required async validation and passes **validated output** to the callback. Duplicate submissions are blocked by default. If editing changes the model while validation is pending, reject that attempt as superseded and let a new attempt run; do not silently submit a mixture of revisions.

After a request has been dispatched, further edits may remain allowed by policy. Success commits a new baseline only if the currently edited revision matches the saved snapshot, or through an explicit reconciliation decision. Do not mark newer unsaved edits pristine merely because an earlier request succeeded. Aborting local waiting does not guarantee a server mutation was undone.

**VAL-06:** `handleSubmit` prevents native submission when appropriate, exposes failure/success state and can focus the first mounted invalid field. It must not perform an irreversible submission from a reactive effect that may rerun.

### 11.5 Accessible field bindings

Bindings MUST cover text, numeric display/parsing, checkbox, radio, select/multi-select, date, file and custom controls through a documented contract. Supply stable IDs, label association, error-description IDs, `aria-invalid`, blur/touched behavior, keyboard operation and IME handling. File objects and password fields are not automatically serialized.

Unmounting a conditional UI control keeps its logical form node by default. Removing the logical node is an explicit operation. Hidden, disabled, readonly and absent have different data and validation semantics. Accessibility tests include keyboard-only navigation, focus after row removal and errors inside collapsed nested groups.

A route leave guard may read a form's aggregate dirty state through its currently owned service and invoke an injected cancellation-aware confirmation UI. Returning permission to leave does not discard values: another guard/resolver/import may still fail. Preserve the current form until the complete navigation is accepted and its owner is safely released. A newly arrived resolver/server snapshot uses the explicit pristine/reconcile/reset policy; it cannot silently erase edits.

## 12. SSR, streaming, hydration and RSC

### 12.1 Request ownership

**SSR-01:** Every application render request creates an isolated root injector, reactive state and resource namespace. Share immutable definitions or explicitly safe infrastructure only. Request context must be explicit or use a tested platform request-context mechanism; never a process-global mutable active injector.

**SSR-02:** Keep the scope alive until rendering/streaming finishes, fails or is aborted, including outstanding owned loader cleanup. `renderToPipeableStream()` returning, or a shell becoming ready, is not request completion [S06]. Use a supported Web Streams adapter on compatible hosts; test Bun and Node separately.

**SSR-03:** Client UI effects do not execute during SSR. Server loaders/preloads perform explicit owned I/O. Computed signals may still track request-local dependencies when required for consistency, but no persistent browser-style component subscriptions are allocated.

### Figure 8 — SSR and hydration lifetimes

```mermaid
sequenceDiagram
  participant Request as Request owner
  participant SSR as React server renderer
  participant Data as Loaders and snapshot store
  participant Browser as Browser runtime
  Request->>Data: Create isolated scope and preload
  Data-->>Request: Initial values and approved snapshot
  Request->>SSR: Render with request injector
  SSR-->>Browser: Stream HTML and matching state payloads
  Browser->>Browser: Recreate services and initial snapshots
  Browser->>Browser: hydrateRoot and attach subscriptions
  Request->>Data: Dispose after finish, failure or abort
```

### 12.2 Transfer contract

**SSR-04:** Transfer is explicit opt-in, with a versioned allowlist and codecs. Never serialize service closures, injectors, effects, subscriptions, DB clients, credentials, file objects, native pointers or the dependency graph. Serialize approved values and resource results plus stable form identities/baselines where required.

**SSR-05:** Transfer keys include application/root identity, service/form scope instance and state key. An identifier such as `cart.items` alone is insufficient when two carts/forms coexist. IDs must not depend on module evaluation timing or random calls during render.

**SSR-06:** Use an immutable hydration snapshot separate from mutable live values. Server output and a component's initial hydration snapshot must represent the same data [S03, S05]. Keep required snapshots available for delayed Suspense hydration. An earlier sibling effect must not change the initial snapshot of a later hydrating boundary.

Registry ownership includes payload, root and navigation generation. Release entries once all dependent boundaries complete hydration or are explicitly abandoned/replaced; never evict data still required by a hydrating boundary. A host without a per-boundary completion signal must use a documented bounded generation/fallback lifecycle strategy, including route supersession and root disposal. Navigation and abandoned-boundary stress fixtures must show that old snapshot generations do not accumulate indefinitely.

**SSR-07:** A rendering boundary may read only a consistent logical version of transferred state. Prevent uncontrolled mutation of source state while it is being rendered, or provide request-versioned snapshots. A client live update after hydration is normal; a mismatch in initial HTML is a bug, not something to suppress broadly.

**SSR-08:** Restore source values before constructing dependent computations, without transiently publishing default-state effects. Restore linked-state overrides and their source revision explicitly. Recompute derived values from identical inputs unless an explicit derived-result codec/version is necessary.

**SSR-09:** Escape embedded payloads safely, enforce configured payload/depth limits and support CSP-compatible delivery. The HTML sink must not treat `</script>` or user-supplied keys as executable code. Use a validated tagged codec for bigint and other allowed non-JSON primitives; never raw `JSON.stringify` on bigint values.

### 12.3 Streaming strategy

First support a stable preloaded application snapshot with streaming React rendering. Then add a versioned boundary snapshot registry before claiming arbitrary resource streaming. Publish a boundary's matching snapshot before the client can hydrate that boundary; do not serialize a late global “current state” that no longer matches earlier HTML.

Tests must include deferred boundaries, network abort before shell, error after shell, missing transfer payload, duplicate scope IDs, two concurrent users, slow resource completion and client edits before late boundary hydration. Hydration errors are observable through a diagnostic hook and fail the fixture.

### 12.4 React Server Components

SSR and RSC are separate features. A Client Component can still render to HTML on the server. RSC code executes in the server environment and passes serializable supported data to Client Components; it cannot transfer a live signal or service closure as an ordinary value [S07, S08].

**RSC-01:** Provide a server-only entry that resolves services from an explicit host-owned request scope; it is not a client Hook. The client entry owns interactivity and subscriptions.

**RSC-02:** Select and pin one RSC-capable host in the iteration 1.0 compatibility ADR; implement and verify its adapter in iteration 1.6. Vite SSR alone is not an RSC implementation. Do not implement Flight or invent server/client serialization rules. Support outside that tested adapter remains unclaimed.

**RSC-03:** Passing initial data seeds client state under an explicit refresh policy. New server props must not automatically erase dirty form edits; choose replace-if-pristine, keyed reconciliation or explicit reset. Revalidation/new server navigation is not the same event as first hydration.

**RSC-04:** Server Functions/API handlers remain responsible for authorization, validation and persistence. A shared TS/Rust/Go calculation is not evidence that a browser request is trusted. Server-only native exports must be absent from browser artifacts in later phases.

### 12.5 First-party router server integration

Section 8A supplies both initial-document preparation and a typed server navigation/data handler for later client transitions. Each request independently validates and matches the target, creates its own injector, executes server authorization and required resolvers, and returns only approved data/redirect/error results. The client cannot authorize a protected server operation by asserting that its guard passed. Critical redirects, not-found/status decisions and initial authorization precede header flush; late streaming failures use the documented stream/boundary error contract. The lifetime ends when the body/owned work completes, fails or aborts, not when a streaming `Response` object is constructed.

Client/server route manifests, URL codec, handler table and transfer payload identify compatible build generations. Hydration recreates the same route/outlet owner identities and immutable initial values; an old payload cannot silently hydrate a new route graph. The mismatch policy must preserve unsaved client edits and avoid reload loops. RSC-02 remains a separate host fixture: if that host owns routing, the fixture proves its explicitly scoped DI/serialization behavior and must not run a second history owner or imply that the full Joinbud router implements that host's RSC protocol.

## 13. Rust compiler and Vite integration

### 13.1 Responsibility split

**COMP-01:** Rust implements source parsing/semantic inspection, Joinbud transformations, diagnostics, framework-specific reachability analysis, cache keys and native CLI orchestration. Oxc is the preferred parser/AST foundation; use existing infrastructure instead of writing a TS parser. Standard bundling, code splitting and general JavaScript DCE remain delegated to the pinned host bundler [S16, S18].

The selected Oxc facilities provide syntax and binding information. A full TypeScript check is separately required. Neither syntax analysis nor TypeScript declarations prove arbitrary runtime objects or schema transformations safe.

Expose reusable framework analysis to the native LSP under section 18.3. CLI and editor rules must agree for identical saved snapshots. Separate session overlays, TS semantic query boundaries and source-coordinate conversion from compiler emission and runtime HMR. The LSP protocol is not the private compiler protocol below.

### 13.2 Native compiler protocol

The initial integration uses a persistent Rust process with a versioned request/response protocol over framed stdio. A thin TypeScript bridge communicates with it. A tested Node-API bridge may accelerate in-process calls, but fallback is the native process, never WASM in Phase 1. NAPI-RS currently distinguishes its Bun compatibility from its primary Node support, so Joinbud must run its own host matrix [S20].

Minimum protocol envelope:

```ts
/** Operation requested from the native compiler process. */
type CompilerMethod = 'transform' | 'analyze' | 'invalidate' | 'shutdown';

/** Isolated host environment used for compilation and cache ownership. */
type CompilerEnvironment = 'client' | 'ssr' | 'rsc';

/** Framed protocol envelope; method-specific payloads require runtime validation. */
interface CompilerRequest {
  /** Protocol version accepted by both the host adapter and native process. */
  protocol: 1;
  /** Identity of the current compiler process/session; changes after restart. */
  sessionId: string;
  /** Correlation identifier for one request and its response. */
  requestId: string;
  /** Monotonic revision within this source ID and environment, not across all files. */
  sourceRevision: number;
  /** Identity of the coherent whole-build generation receiving this result. */
  buildGeneration: string;
  /** Selects the operation and its validated payload schema. */
  method: CompilerMethod;
  /** Prevents client, SSR and RSC work from sharing an incompatible cache entry. */
  environment: CompilerEnvironment;
  /** Canonical logical source identity in the current project. */
  sourceId: string;
  /** Hash of the source content relevant to this request. */
  contentHash: string;
  /** Hash of the effective compiler/target options. */
  optionsHash: string;
  /** Untrusted transport value until the selected method's schema validates it. */
  payload: unknown;
}
```

**COMP-02:** Validate protocol versions, framing and output sizes. Structured diagnostics include code, severity, source span, related spans and suggested correction. Logs use a separate channel from machine responses. Support process crash/restart, timeouts, obsolete-generation rejection and bounded concurrency. No per-file process startup in the hot path.

`sessionId` changes when the compiler process/session restarts. `sourceRevision` is scoped to a source ID and environment; it does not discard a concurrent transform for another file. `buildGeneration` identifies a coherent whole-build publication. Responses echo all three plus request ID, source ID and environment. Independent transforms can finish in any order, but final output must reference one compatible source/configuration generation. Reserve stdout for frames and stderr for logs; ADR 6 fixes the frame encoding. Test interleaved two-file and client/SSR requests, crash recovery and rapid edits.

**COMP-03:** Cache keys include source/import dependencies, tool versions, target/environment, transformation options, feature flags, production defines and schema/ABI version where relevant. Do not share client and server caches under a source path alone. An absolute path must not become a public artifact identity.

### 13.3 Transform correctness

- Preserve comments relevant to directives, source maps and diagnostic positions.
- Respect `'use client'`, `'use server'`, top-level await, module side effects and import conditions.
- Resolve API aliases and shadowing using symbols, not text matches.
- Preserve fixed Hook ordering; reject unsupported conditional/local state syntax.
- Preserve current props and actual event callback semantics; never hoist closures based only on their spelling.
- Do not annotate arbitrary user factories/calls as pure. Argument evaluation can be observable even if a helper's allocation is removable.
- Keep dynamic runtime DI overrides and reactive dependencies intact.
- Run transformed/untransformed differential fixtures for the documented syntax subset.

### 13.4 Vite plugin

The plugin handles inclusion filters, environment selection, virtual modules, source maps, diagnostics, native process lifetime and HMR messages. It must not make every TS/CSS edit rebuild Rust application crates. The current Vite environment plugin surface contains version-sensitive APIs; isolate the adapter and pin/test the selected version [S17].

```ts
import { joinbud } from '@joinbud/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/** Proposed integration configuration; supported options are validated at startup. */
export default defineConfig({
  plugins: [
    joinbud({
      compiler: { transport: 'subprocess', mode: 'safe' },
      react: { automaticTracking: true },
      compute: { enabled: false }, // Phase 1 contract.
    }),
    react(),
  ],
});
```

The example does not certify plugin ordering against every React Compiler version. Iteration 1.7 must establish the supported transform ordering, preserve directives and compare React Compiler on/off. Unsupported combinations fail clearly or use explicit runtime APIs; they do not silently disable correctness protections.

### 13.5 DI optimization

Safe initial optimizations include descriptor-level dead export elimination, static diagnostic graphs, constant metadata and reduced repeated lookups where ownership and overrides remain equivalent. Token lookup speed alone must not justify changing resolution semantics.

Deep provider/member pruning is a separate optimization tier. A provider array is live data; dynamic `get`, multi-provider composition, provider enumeration, initialization hooks and overrides can make entries observable. A service object can escape to user code. The compiler must retain uncertain values and explain why.

### 13.6 Route graph and typed generation

The Rust route analyzer starts at declared application route entries and follows the supported static definition/import subset. It emits IDs, composed patterns, parent/outlet relationships, lazy module references and diagnostics; it does not evaluate arbitrary application code or make every route-looking workspace file live. TypeScript semantic tooling supplies TS/schema type checking, generated app-bound callback contracts and editor fixtures. Keep contract modules independent of guard implementation inference to avoid a generated-map cycle.

Browser/server manifests and type outputs form one coherent generation with URL-codec and handler compatibility. The generated declarations may describe lazy modules without statically importing their component/provider implementations into browser startup. Runtime registration for genuinely dynamic routes needs an explicit declared contract or a diagnosed untyped/dynamic boundary. Section 8A defines the accepted authoring subset, defaults and generation failure behavior. Route generation errors preserve the last valid dev generation with a visible diagnostic; production/CI checks fail instead of publishing mismatched artifacts.

LSP-08 additionally requires a visible generated-contract boundary in editors. Unsaved analyzer knowledge, generated declarations consumed by the host TS service and the running app generation must not be conflated. Editor integration must not force lazy feature code into initial bundles or write unsaved buffers to disk.

## 14. Reachability and cross-language elimination

### 14.1 The required rule

**DCE-01:** Include native exports because they are required by retained application behavior, not because they are defined, annotated, imported, mentioned, or used only in dead TypeScript code.

This applies transitively: an unused TS wrapper can reference an unused service that references a native function. If the entire chain is safely removable and contains no required observable behavior, its native reference must not survive. The same rule applies to statically dead branches and unused re-export chains.

### 14.2 Concrete case from the requirements

```ts
import { calculateTotal, calculateAverage } from 'virtual:joinbud/compute/math';

function unusedReport(values: number[]) {
  return calculateAverage(values);
}

function unusedInvoice() {
  return calculateTotal({ quantity: 2, unitPriceMinor: 500n });
}

/**
 * Provides a live pure export while the compute callers remain unreachable.
 * @param name - Text included in the greeting fixture.
 * @returns A greeting without initializing the optional compute bridge.
 */
export function formatGreeting(name: string) {
  return `Hello, ${name}`;
}
```

For an application whose reachable code uses only `formatGreeting`, neither native binding is retained. Result: **zero compute WASM assets and zero compute loader/worker runtime in that application output**. A different application that calls `unusedInvoice` through a reachable handler must retain the total export despite its misleading name.

### Figure 9 — Dead TypeScript callers do not keep native exports alive

```mermaid
flowchart TD
  Entry["Application entry"] --> Live["Reachable invoice action"]
  Live --> Total["calculateTotal binding"]
  Total --> Native["Selected native export root"]
  Dead["Uncalled report function"] -. "dead reference" .-> Average["calculateAverage binding"]
  Average -. "not an export root" .-> Removed["Excluded from generated entry"]
  Native --> Linked["Native dependencies and runtime support"]
  Linked --> Artifact["One consolidated Rust WASM"]
```

### 14.3 Roots and conservative boundaries

| Case | Required treatment |
| --- | --- |
| Unused import / uncalled removable local function | Eliminate after normal side-effect analysis. |
| Export only from an unreferenced internal module | May eliminate in a closed application build. |
| Public library entry export | Retain: downstream consumers are outside this application's analysis. |
| Registered event callback / callback passed to unknown code | Potential execution root if registration/escape is reachable. |
| Literal false production branch | Eliminate using the exact build's defines. |
| Permission flag or runtime configuration | Retain all possible branches; current user behavior is not static proof. |
| Static dynamic import of a lazy route | Include as reachable asynchronous entry; users need not have visited it during development. |
| Namespace lookup with unknown key | Retain possible selected functions or require an explicit supported export list. |
| Pure unused service descriptor | Eliminate if no live registration, initializer or escape pins it. |
| Live service with unused-looking member | Eliminate only if non-escape, object observability and factory side effects are proven safe. |
| Active effect with ignored return value | Retain; observable work remains. |
| Module initializer / getter / proxy / unknown call | Preserve observable behavior; report retention rather than guessing. |
| Native helper called by a retained function | Retain native semantics; linker may inline the helper rather than preserve its name. |

**DCE-02:** Whole-program analysis is conservative. JavaScript's dynamic behavior prevents a universal proof of every possible dead function. The default is sound retention, not an unsafe “remove everything unobserved” mode.

### 14.4 Pure descriptors and eligible exports

Service/token definitions and generated native binding declarations SHOULD have no eager registration or initialization. A native export annotation means **eligible for binding generation**, not “always exported from the final binary.” Produce actual WASM export wrappers only for retained roots.

Calling a binding may load a module or perform observable computation; do not blanket-mark calls pure merely because their results are ignored. `signal(sideEffect())` cannot lose its argument side effect just because the signal allocation is unused. Effects, active resources and disposal registrations are not pure lazy computed allocations.

### 14.5 Verified two-pass production pipeline

1. **Discover declarations.** Resolve language package identities and supported function contracts without turning them all into final native exports. Type checks/metadata extraction may still examine otherwise dead source; this is distinct from shipping it.
2. **Build analysis generation.** Use side-effect-equivalent virtual TS/JS bindings, exact production entries, defines, aliases, conditions and plugin order. Run standard JavaScript tree shaking.
3. **Extract live binding identities.** Use a proven bundler plugin contract, supplementing retained-output AST analysis when needed. An import scan or “module is present” flag is insufficient.
4. **Freeze export manifest.** Record target, source generation, canonical function identities, ABI versions, retention reasons, configuration and toolchain hashes.
5. **Generate native entry.** One application link target per compute language/compatible target/configuration. Export only selected wrappers; let language compilers/linkers keep native transitive dependencies.
6. **Compile/link/optimize.** Use the actual Rust/Go compiler and pinned binding/optimizer versions. Do not substitute a TS guess of the native call graph.
7. **Generate real bridges and final JS.** Their native requirements must be a subset of the frozen set. They must have equivalent side-effect behavior to the analysis stubs and must not introduce eager registration that pins all exports.
8. **Verify final closure.** Check all surviving bridge calls against available native exports. If the final live binding set shrinks, regenerate/relink against the smaller set and repeat final verification until stable, using a bounded fixed-point protocol. Selected public compute exports must match the verified live/explicitly retained binding set; necessary ABI/runtime support exports and native transitive helpers are reported separately. A growing set, changed source/configuration or nonconvergence fails with diagnostics or restarts a fresh coherent generation; it must not ship an under-linked or silently over-retained result while claiming exact elimination.
9. **Hash and publish atomically.** The final JS, types, ABI manifest, WASM and SSR assets belong to one build generation. Failed builds do not partially overwrite a good release directory.

Rolldown exposes rendered-module/export metadata, but that metadata is not itself a complete call graph. A proof of concept must validate aliases, re-exports, inlining, namespace access, multiple entries and virtual modules before this pipeline is accepted [S18, S19].

### Figure 10 — Production bundling across the language boundary

```mermaid
flowchart TD
  TS["TS and TSX application entries"] --> Shake["JS optimization with semantic compute bindings"]
  Shake --> Roots["Retained binding manifest"]
  Rust["Rust files and eligible contracts"] --> Entry["Generated Rust application entry"]
  Roots --> Entry
  Entry --> Link["Cargo, linker and WASM processing"]
  Link --> Wasm["Consolidated Rust WASM asset"]
  Roots --> Bridge["Generated TypeScript declarations and JS bridge"]
  Wasm --> Final["Final bundle verification"]
  Bridge --> Final
  Shake --> Final
```

### 14.6 Required deep-pruning subset

Before claiming service-member pruning, define a closed-world subset: compiler-known service helper, statically known factory, stable object shape, direct member accesses, no getters/proxies/enumeration/spread observability, no unknown escape, no dynamic token substitution, and pure removable initializers. Test both positive and counterexample fixtures.

**DCE-03:** If proof fails, retain the object/member and emit a machine-readable reason. An agent must not mark arbitrary user code pure or hide retained bytes to meet a bundle target. The advanced subset is an incremental optimization, not a Phase 1 correctness dependency.

**DCE-04:** Client, SSR and RSC manifests are separate. Functions used only on the server must not be exported into browser WASM. Build/config branches must not accidentally pull secrets or server dependencies into the browser. Tests inspect artifacts, not only source annotations.

**DCE-05:** If no compute binding survives, omit the compute runtime, bridge, workers and WASM entirely. Go usage does not cause Rust compute runtime artifacts merely because the compiler itself is written in Rust.

### 14.7 One consolidated asset by default

Source files may be organized freely within valid language packages. Consolidation is implemented by generated link roots, not concatenating source text or merging arbitrary already-built binaries. Rust privacy, crate features, incompatible versions, platform restrictions and Go initialization semantics still apply.

Application-wide consolidation can increase first-use downloads when a rare feature is large. Report that tradeoff. Route/isolation splitting is an explicit future option; it MUST NOT silently replace the user's chosen default. Rust and Go are separate runtime ABIs and do not automatically become one mixed-language WASM binary.

Reports distinguish eligible functions, retained binding exports, native helpers/runtime glue, final assets and bytes. Native inlining/removal makes source function counts unsuitable as a binary-size measure.

### 14.8 Router reachability roots

Configured public routes reachable by direct URL are live application behavior even when no internal link or recorded user session visits them. Preserve retained lazy routes, their guards/resolvers/providers and runtime-conditional alternatives; a current permission result is not build-time dead-code proof. Analyze each client/server target separately and exclude server-only implementations through the explicit build boundary, not by trusting browser flags.

Metadata needed for ID lookup and lazy discovery must not eagerly import every implementation. In Phase 2+, native calls reachable only through a retained lazy route remain compute roots, while genuinely dead TS callers within that route may still be removed under the existing proven subset. No per-route WASM split is introduced by this requirement; the consolidated compatible-language/target policy remains in force.

## 15. Development workflow and hot replacement

### 15.1 Phase 1 hot reload

**HMR-01:** Vite/React Fast Refresh handles compatible component edits. TS/CSS changes do not compile the Joinbud Rust compiler. Framework contributors editing compiler Rust rebuild/restart the native process; application developers use its already-built executable.

**HMR-02:** Service definitions/closures cannot be edited in place reliably. On supported edits, capture only declared transferable state, construct the new service, deactivate old work and activate the new generation. Unsupported factory shape changes remount the affected boundary with a visible explanation. React state retention follows the host's compatibility rules.

In development, compiler-owned stable descriptor IDs map canonical project/module/export identity and HMR generation to the same logical token across a compatible module update. This registry is scoped to the development application/environment; it is not a production eager service registry. A display name alone is insufficient. Incompatible identity, dependency or interface changes invalidate dependent scopes. Existing escaped service objects and captured action functions require supported stable forwarding facades or consumer remount; the runtime must not leave old closures silently active. Test token identity, duplicate application roots, replacement cleanup and an event handler captured before the update.

**HMR-03:** Editing a form schema or shape uses explicit node reconciliation/migration; no automatic reuse of fields with incompatible types. Incompatible edits reset the affected scope and report it. Development errors never falsely label a stale build as current.

### 15.2 Phase 2/3 replacement state machine

#### Figure 11 — Atomic native replacement

```mermaid
stateDiagram-v2
  [*] --> Active
  Active --> Building: Native source changed
  Building --> Active: Build failed, retain good generation
  Building --> Staging: Complete artifact and ABI ready
  Staging --> Active: Compatibility failed, report error
  Staging --> Swapping: Initialize candidate and validate
  Swapping --> Active: Publish new generation atomically
```

**HMR-04:** Native edits require recompilation and often relinking of the consolidated artifact. Reuse Cargo/Go caches; do not promise function patching or an arbitrary subsecond latency. Development may retain a superset of exports to avoid rebuilding on every TS edit, while production uses exact reachability.

**HMR-05:** A stable generated TS proxy selects an implementation generation per call. Stage a complete artifact, declarations, codec and ABI manifest, then swap atomically. Keep the previous implementation when build/validation fails; show the failing generation in the overlay.

**HMR-06:** In-flight results carry operation and module generations. Pure queries may be cancelled/recomputed under an explicit policy. Never automatically replay a mutation with external effects. Existing native handles stay attached to their original instance/generation; migration requires an explicit versioned protocol or recreation.

**HMR-07:** Native addons/processes may require worker/server restart; never assume safe unload. A new WASM instance can coexist temporarily while old work drains, increasing peak memory. Bound retired generations and timeouts; do not leak them after repeated edits.

**HMR-08:** A changed public signature regenerates `.d.ts` and invalidates affected TS consumers before code activation. Incompatible consumers receive diagnostics rather than calling a mismatched ABI. Two rapid saves must not let an older slow build overwrite a newer one.

### 15.3 Change matrix

| Edit | Required rebuild/replacement |
| --- | --- |
| React TSX / CSS with unchanged compute export/ABI/configuration closure | Normal affected Vite graph; no application Cargo/Go build. |
| TS edit makes a new native export reachable or changes compute target/contract | Phase 2/3 codegen and native rebuild/relink if the current development artifact does not already satisfy the new required closure. |
| TS service logic | TS transform plus scoped compatibility/recreation policy. |
| Joinbud compiler Rust, contributor mode | Rebuild compiler, restart process, invalidate transform cache version. |
| Rust application function body, Phase 2 | Cached crate rebuild plus consolidated relink and Rust artifact replacement. |
| Rust exported signature | Same plus generated TS contract validation. |
| Go package body/signature, Phase 3 | Go package-aware rebuild plus runtime/worker replacement. |
| Native dependency/toolchain/configuration | Invalidate corresponding build cache and all affected ABI artifacts. |

Build jobs use bounded queues and content hashes, and prioritize current generations. Unrelated TS HMR should remain responsive while compute recompiles. “No native rebuild for TS edits” applies only when the required compute closure remains satisfied; Phase 1 has no application compute closure at all. Cache reuse is a performance feature, not permission to use artifacts from the wrong environment or feature set.

### 15.4 Route HMR and navigation generations

Route component edits use the supported React refresh path. Definition, ID, parent path, query codec, guard/provider, lazy module or server-handler edits regenerate the affected route artifacts and typings, then publish a complete compatible generation. Never combine a fresh route map with old handler IDs or stale query types. Abort/supersede pending old-generation navigations and ignore uncancellable late imports/results.

Retain committed scopes only when their route identity/provider/data contracts remain compatible. An active route removal or incompatible contract change follows an explicit rematch/remount/reload policy that first protects dirty drafts and bounds retained snapshots; no silent draft loss or repeated reload loop. HMR must not replay mutations or automatically run a leave dialog as if source editing were ordinary user navigation. A failed generation keeps the last valid development app with diagnostics; it fails production and freshness checks. Matching browser/server generations and safe transition behavior are part of A-73.

## 16. Phase 2: Rust Compute

### 16.1 Scope and execution contracts

Add optional developer-authored Rust logic while leaving the signal/DI/forms runtime in TypeScript. Ordinary apps that do not enable/import compute pay no compute-specific browser bytes or initialization cost. No runtime package may unconditionally import the compute SDK.

The canonical initial import is a generated logical module, such as `virtual:joinbud/compute/accounting`. Direct `.rs` imports may be added as sugar once tooling maps them to a Cargo crate/module/export identity. A Rust file alone is not a buildable package; private/nonexported items and unsupported generic interfaces produce diagnostics.

### 16.2 Function and type mapping example

```rust
// Proposed Joinbud SDK attributes; these must be implemented in Phase 2.
use joinbud_compute::{export, ComputeType};
use serde::{Deserialize, Serialize};

/// Inputs to the checked integer multiplication used by this compute example.
#[derive(Serialize, Deserialize, ComputeType)]
#[serde(rename_all = "camelCase")]
pub struct TotalInput {
    /// Unsigned item count, represented as a checked uint32 in the TS bridge.
    pub quantity: u32,
    /// Signed per-item amount in minor currency units; transported as TS bigint.
    pub unit_price_minor: i64,
}

/// Checked result expressed in the same minor currency units as the input.
#[derive(Serialize, Deserialize, ComputeType)]
#[serde(rename_all = "camelCase")]
pub struct TotalOutput {
    /// Signed 64-bit product; transported exactly rather than rounded to JS number.
    pub total_minor: i64,
}

/// Multiplies quantity by unit price without silently wrapping on overflow.
///
/// # Errors
/// Returns `Err("overflow")` when the product cannot be represented as an i64.
/// The generated bridge maps this domain failure according to section 16.3.
#[export]
pub fn calculate_total(input: TotalInput) -> Result<TotalOutput, String> {
    input.unit_price_minor
        .checked_mul(i64::from(input.quantity))
        .map(|total_minor| TotalOutput { total_minor })
        .ok_or_else(|| "overflow".to_owned())
}
```

This attribute declares eligibility and contract metadata; it must not automatically pin the function as a final public WASM export. Selected application wrappers perform encoding/decoding and runtime checks.

Generated declaration-file excerpt; source comments and ABI metadata produce this documentation under DOC-06:

```ts
// Generated from the accounting compute contract; edit source docs or the generator.

/** Inputs to checked integer multiplication; validated before backend execution. */
export interface TotalInput {
  /** Item count: an integer from 0 through 4,294,967,295. */
  quantity: number;
  /** Minor currency units in the signed 64-bit range; encoded without precision loss. */
  unitPriceMinor: bigint;
}

/** Product expressed in the input's minor currency units. */
export interface TotalOutput {
  /** Checked signed 64-bit product, decoded as an exact bigint. */
  totalMinor: bigint;
}

/** Controls cancellation of one request without transferring ownership of the backend. */
export interface ComputeCallOptions {
  /**
   * Requests cancellation; interrupting running work depends on backend capability.
   * @defaultValue undefined
   */
  signal?: AbortSignal;
}

/**
 * Calculates a checked quantity-by-price product through the selected compute backend.
 * @param input - Values checked against the generated uint32/int64 contract.
 * @param options - Optional per-call cancellation request.
 * @returns A promise for the exact product; failures reject with a normalized compute error.
 * @remarks
 * Initialization is lazy. Integer overflow becomes DOMAIN_ERROR under section 16.3.
 * Cancellation suppresses stale delivery; it does not always interrupt running native work.
 */
export declare function calculateTotal(
  input: TotalInput,
  options?: ComputeCallOptions,
): Promise<TotalOutput>;
```

Separate consuming application module; it imports the generated declaration/runtime pair:

```ts
import { calculateTotal } from 'virtual:joinbud/compute/accounting';

const result = await calculateTotal({ quantity: 2, unitPriceMinor: 500n });
console.log(result.totalMinor);
```

`wasm-bindgen` supports numeric conversions and generated bindings, but its default exported Rust structs can become generated JS classes. Joinbud's plain-record interface therefore requires an explicit codec/code-generation layer; it is not obtained by assuming every Rust struct becomes a TS interface automatically [S21, S22].

### 16.3 Versioned compute interface

**COMPUTE-01:** A language-neutral interface representation records stable export identity, inputs/output, numeric widths, nullability, tagged unions, error variants, execution capability, ownership, side-effect classification and ABI version. Generated TS declarations and runtime codecs come from the same representation.

| Supported contract type | TypeScript mapping | Requirement |
| --- | --- | --- |
| Boolean, UTF-8 string | `boolean`, `string` | Explicit decoding errors; input length limits. |
| Fixed 8/16/32-bit integers | `number` | Check finite/integer/range; no silent truncation/wrapping. |
| 64-bit signed/unsigned integers | `bigint` | Exact transport; JSON/process/SSR uses a tagged string codec. |
| Floating point | `number` | Declare NaN/infinity/signed-zero policy and numerical tolerance. |
| Option / nullable | `T \| null` | Distinguish absent object key from null only if contract explicitly models both. |
| Owned record and array | Interface and `T[]` | Generated recursive codec; bounded depth/size. |
| Tagged enum | Discriminated union | Explicit tag and field names. |
| Bytes / numeric buffers | Typed arrays | Document copy/transfer/borrow semantics. |
| Error result | Structured `ComputeError` / rejected Promise | Stable code/details; redact internal paths/stacks by default. |

Raw pointers, references into temporary memory, arbitrary callbacks, trait objects, unbounded generics, target-sized integers and arbitrary collection key types are rejected in v1 unless a dedicated adapter defines semantics. There is no blanket `any` ambient declaration for all `.rs` imports. Runtime validation remains necessary because TS types are erased and JavaScript callers can bypass them.

The common failure envelope carries `code`, `message`, optional safe `details`, `exportId` and operation/module generation. Minimum codes distinguish `INPUT_INVALID`, `DOMAIN_ERROR`, `CANCELLED`, `TIMEOUT`, `BACKEND_UNAVAILABLE`, `TRANSPORT_ERROR` and `MODULE_TRAP`. The example's `Result<T, String>::Err` becomes `DOMAIN_ERROR` with that string as its message; never derive an unstable code from message text. An exported domain-error enum may define additional stable application codes. Async facades reject with the normalized failure and expose a type guard for unknown caught values; TypeScript does not provide checked Promise-rejection types. Synchronous facades throw the same normalized contract. A trap/crash can invalidate an instance generation, and must not trigger automatic mutation replay.

### 16.4 Async, synchronous and background APIs

The default exported compute facade is asynchronous to allow lazy loading and backend selection. **It is not valid inside synchronous `computed()` as a numeric result.** Use `computeResource`, implemented as a thin adapter over the common resource lifecycle, with cancellation/generation rules.

```ts
const summary = computeResource({
  params: () => ({ quantity: quantity(), unitPriceMinor: unitPriceMinor() }),
  compute: calculateTotal,
});
```

An explicitly separate initialized synchronous facade may be provided for short pure functions. Initialization happens outside rendering before it is available. Heavy CPU work runs in a worker or native background task; returning a Promise around a synchronous WASM call does not move it off the UI thread.

Cancellation has three distinct levels: prevent queued execution, suppress stale publication, and actually interrupt running work. Suppression is mandatory. Interruption requires cooperation, chunking, a termination boundary or a documented backend feature. Terminating a shared worker affects its other jobs and handles; schedule accordingly.

### 16.5 Modules, instances and memory

**COMPUTE-02:** Cache a compiled artifact/module by content hash, target, ABI and execution policy. Cache initialization promises so simultaneous first calls do not instantiate redundantly. Remove failed initialization entries only if they still refer to the same failed generation.

**COMPUTE-03:** The compiled `WebAssembly.Module` and a `WebAssembly.Instance` are different objects; modules may be reused/instantiated multiple times [S23]. One downloaded asset can lead to one instance per worker or isolation context, with separate memory. Do not promise one globally shared memory across tabs, workers and SSR requests.

### Figure 12 — Shared asset with bounded execution instances

```mermaid
flowchart TD
  Asset["One Rust WASM asset"] --> Module["Cached compiled module"]
  Module --> WorkerA["Worker A: instance and memory"]
  Module --> WorkerB["Worker B: instance and memory"]
  Queue["Bounded task queue"] --> WorkerA
  Queue --> WorkerB
  ServiceA["Editor A: isolated TS state"] --> Queue
  ServiceB["Editor B: isolated TS state"] --> Queue
```

Start with one shared worker for heavy browser compute. A bounded pool is opt-in after measurement. Never spawn a worker or instantiate WASM per function, service, render, or invocation.

**COMPUTE-04:** Transferable buffers can detach the sender's buffer. Copy by default, or require explicit ownership transfer and prevent reuse. A WASM view can become invalid after memory growth; a borrowed-view API must state lifetime/reacquisition rules. Stateful handles are generation-bound and require explicit dispose; garbage-collection finalizers are not the correctness mechanism.

SharedArrayBuffer/multithreaded WASM is a later opt-in capability with browser/header tests, not a prerequisite for ordinary Compute. Zero-copy is a specific measured backend property, not a generic claim for JSON/objects.

### 16.6 SSR and server-native execution

Server rendering may compute through a server WASM adapter or a separately verified native/process backend. Request cancellation, tenant isolation, worker saturation and resource limits apply. Reuse stateless implementation infrastructure without sharing user application state.

Transfer approved result values, input/contract/cache version and freshness metadata. Hydrate without rerunning an identical valid initial computation, then lazily load browser compute only when needed. If client/server implementations differ, contract fixtures cover exact integer/error semantics and explicitly bounded floating-point tolerances.

Native addon support is advertised only for tested OS/CPU/runtime combinations. Process isolation is a valid fallback. Bun compiled-server packaging must test embedded assets, runtime loaders, `.node` dependencies, system libraries and clean-machine execution; a single-file result is not guaranteed merely by a `--compile` flag [S20, S26].

## 17. Phase 3: Go Compute

Go uses the same logical contracts, DCE manifest, generated TypeScript facade and resource lifecycle, with language-specific adapters. Existing TS/Rust users must not need Go to install, test or build their supported path.

### 17.1 Go function example

```go
// Package accounting contains the optional Go implementation of shared compute contracts.
package accounting

// TotalInput describes the checked integer multiplication inputs.
type TotalInput struct {
	// Quantity is an unsigned item count, validated as uint32 by the bridge.
	Quantity uint32 `json:"quantity"`
	// UnitPriceMinor is a signed minor-unit amount transported exactly as TS bigint.
	UnitPriceMinor int64 `json:"unitPriceMinor"`
}

// TotalOutput contains the checked product in the same minor currency units.
type TotalOutput struct {
	// TotalMinor must fit int64 and must not be rounded through a JavaScript number.
	TotalMinor int64 `json:"totalMinor"`
}

// CalculateTotal multiplies quantity by unit price and returns an error on int64 overflow.
//
//joinbud:export
func CalculateTotal(input TotalInput) (TotalOutput, error) {
	// Implementation must check int64 overflow before multiplication.
	return checkedTotal(input)
}
```

`//joinbud:export` is proposed adapter metadata, not a Go compiler directive. `checkedTotal` is application domain logic; the example deliberately does not present unchecked arithmetic as a production implementation. The generated TS contract matches section 16 only after the Go codec implements exact bigint transport; struct JSON tags alone are insufficient.

### 17.2 Go adapter requirements

| ID | Requirement |
| --- | --- |
| GO-01 | Use Go's parser/type/package tools and `go build`; the Rust orchestrator does not implement Go's compiler. |
| GO-02 | Resolve source in its Go module/package context and dependency graph. A lone `.go` import is mapped to that context, not compiled as an isolated function. |
| GO-03 | Generate one application-level browser Go WASM by default when live Go exports exist; preserve necessary package initialization and reachable support runtime. |
| GO-04 | The browser adapter generates a `package main` entry and owns initialization/callback lifetime. Standard browser Go uses its JavaScript/WASM runtime integration and the support script from the pinned matching Go toolchain. Browser `js/wasm`, WASI and their export mechanisms are distinct host contracts [S24]. |
| GO-05 | TinyGo is an explicit separately tested compiler target with its own compatibility limits, never a silent substitute [S25]. |
| GO-06 | Server support starts with a bounded persistent process protocol. Native C-shared/addon bridging is optional later and needs explicit ownership/thread/runtime tests. |
| GO-07 | Validate fixed-width types; avoid public Go `int`/`uint` portability assumptions. Map `(T, error)` to the common structured error contract. |
| GO-08 | Hot replacement restarts/stages a runtime/worker generation; keep callbacks and goroutine lifetime owned. Native Go runtime memory is not migrated automatically. |
| GO-09 | Re-run all reachability, security, hydration, memory, HMR and correctness fixtures. Measure total startup/runtime support costs, not just function CPU time. |

Changing a DI compute provider from Rust to Go may keep the consumer interface stable. It does not imply identical latency, runtime footprint, concurrency, numerical results or cancellation behavior; these are contract-tested properties.

## 18. CLI, diagnostics and developer tools

### 18.1 Commands by phase

| Command | Phase | Required behavior |
| --- | --- | --- |
| `joinbud create <name>` | 1 | Generate a minimal TS/React/Vite app; refuse overwrite by default. |
| `joinbud dev` | 1 | Start Vite and native compiler lifecycle; surface diagnostics and clean child processes on exit. |
| `joinbud build` | 1 | Run target transforms/builds, type checks and output verification; nonzero exit on failure. |
| `joinbud check` | 1 | Type and framework diagnostics without implying a production build. |
| `joinbud test` | 1 | Orchestrate configured test suites with stable exit codes. |
| `joinbud analyze` | 1 | Emit readable and JSON reports with retained-code reasons and dependency data. |
| `joinbud bench` | 1 | Run frozen scenario protocol; collect metadata/results without changing the baseline. |
| `joinbud doctor` | 1 | Report tool versions, platform capability and configuration problems. |
| `joinbud lsp --stdio` | 1 | Run the native language server with negotiated LSP capabilities and clean process lifecycle. |
| `joinbud doctor --editor` | 1 | Report editor/native/TS adapter compatibility, active generation policy and executable resolution without installing or changing configuration. |
| `joinbud routes generate` | 1 | Generate per-app route manifests, typed targets/callbacks and provenance from declared entries. |
| `joinbud routes check` | 1 | Validate route/outlet/query contracts and generated freshness without rewriting source; fail contradictions. |
| `joinbud routes inspect` | 1 | Show IDs, paths, lazy boundaries, outlet owners and client/server eligibility; support readable/JSON output. |
| `joinbud preview` | 1 | Preview an existing build; never silently rebuild using different options. |
| `joinbud package --target bun` | 1+ | Optional deployment packaging with explicit target capability results. |
| `joinbud compute check/build` | 2 | Validate contracts and generate selected Rust artifacts. |
| `joinbud compute inspect` | 2 | Show live exports, ABI, modules/instances policy and artifact bytes. |
| Go compute subcommands | 3 | Same interface, capability-gated Go adapter. |

No CLI command publishes packages, pushes branches, changes a remote environment or sends messages unless the owner has authorized that action. Local build/dev operations should not prompt repeatedly for ordinary reversible work.

### 18.2 Diagnostics and development inspection

Stable diagnostic categories include invalid injection context, missing provider, cyclic dependency, render-time side effect, unsupported Hook lowering, unsafe computed capture, schema-path mismatch, stale operation, unsupported ABI type, unknown dynamic native export and incompatible generation.

Routing categories additionally include duplicate/unknown route ID, incomplete branch match, invalid URL/query, parameter shadowing, conflicting query contracts, missing/duplicate outlet, ambiguous owner, guard denial/redirect cycle, resolver-not-found/error/timeout, lazy import failure, cancelled/stale navigation, unsupported dynamic discovery, generated contract drift, history restoration failure and server/client generation mismatch. These outcomes are distinct and retain a source/route/navigation identity where applicable.

The analyze report must provide `why-retained` and `why-removed` evidence when available, with conservative-retention reasons rather than fabricated precision. Separate build-tool sizes from client assets and export counts from internal native code.

The first DevTools increment exposes scoped injector and dependency inspection, signal observer counts, effect cleanup/activation, form node identity/status, resource revisions and HMR generation. Values are redacted by default where sensitive; inspection is opt-in and excluded from production. A polished browser extension is not a Phase 1 release dependency.

Routing inspection adds definition/active/pending trees, outlet-owner keys, guard/resolver phase timings, cancellation reasons, history entry and manifest generations. Query values, form values, session data and resolver payloads are redacted by default; route patterns and symbolic IDs usually suffice.

Editor diagnostics add unsupported host capabilities, missing/incompatible native binaries, pending/stale generated contracts, incomplete analysis scope, ambiguous refactor targets and invalid document/project revisions. Static diagnostics must not claim runtime-only errors have been proven. Browser DevTools and the source language server remain separate optional-to-use developer surfaces; the latter is a required Phase 1 deliverable.

### 18.3 Language server and editor architecture

#### 18.3.1 Product scope and component ownership

**LSP-01 — Required Phase 1 capability:** Ship a first-party Joinbud language server and tested VS Code and Zed integrations during Phase 1. Generated TypeScript declarations and ordinary route IntelliSense remain useful without the extension; they are not evidence that the dedicated language server exists. The language server is a native Rust developer-tool process, available through `joinbud lsp --stdio`. It is absent from application runtime imports, browser assets and deployed SSR execution. Phase 2/3 extend it for compute contracts; they do not postpone its foundation. Section 20.2 assigns 1.L0–1.L4, and section 21.6 supplies the release tests.

**LSP-02 — Shared analysis, separate sessions:** Factor the compiler's supported Joinbud analysis into a reusable native Rust library, provisionally `joinbud-analysis`. The compiler, `joinbud check`, route tooling and `joinbud-lsp` consume the same binding-aware rules, diagnostic catalogue, dependency graph and authored-source mappings. Give editor sessions their own document overlays and project snapshots; sharing code does not mean sharing mutable editor state or overwriting a running build generation. Editing must not launch a production bundle, restart Vite or rebuild Cargo on each keystroke. Compiler RPC and LSP are different protocols; reuse analysis behind explicit adapters, not by pretending COMP-02 frames are LSP messages.

**LSP-03 — Standard TypeScript remains authoritative:** Keep source as supported TypeScript/TSX and recognize Joinbud APIs by resolved imports/bindings, including supported aliases and re-exports. An unrelated function called `signal` or `defineRoutes` must not acquire Joinbud semantics. The host's TypeScript service owns normal TS syntax, types, signatures, generic symbol navigation and rename; the Rust analyzer does not implement a second TS type system. Biome retains formatting and its assigned lint rules. TS language-service plugins and a standard LSP are different integration mechanisms; a plugin does not change `tsc` syntax, emit or type-checking rules [S64, S65]. Future custom syntax would require a separate compiler/parser/editor contract and is not introduced by this amendment.

| Layer | Primary responsibility |
| --- | --- |
| TypeScript/TSX grammar and host TypeScript service | Existing syntax highlighting, TS language semantics, ordinary completion and symbol operations. |
| Joinbud shared Rust analysis | Framework contracts, route/DI/form metadata, proven framework diagnostics and source relationships. |
| Joinbud native LSP | Open-document/project state, protocol requests, framework features, cancellation and bounded caches. |
| Editor adapter | Native process startup, workspace activation, feature ownership, settings, commands and status. |
| Biome | The existing formatting, linting and import-organization ownership. |
| Generated app contracts | Portable typed APIs consumed by the regular TypeScript checker and editor service. |

### Figure E1 — Compiler and editor share framework analysis

```mermaid
flowchart TD
  Source["TS and TSX source"] --> Editor["Editor document buffers"]
  Source --> Compiler["Compiler and CLI checks"]
  Editor --> TS["Existing TypeScript service"]
  Editor --> Client["Thin editor adapter"]
  Client --> LSP["Native Joinbud language server"]
  LSP --> Analysis["Shared Rust framework analysis"]
  Compiler --> Analysis
  Analysis --> Contracts["Versioned framework and route contracts"]
  Contracts --> TS
```

The contracts-to-TypeScript edge represents the explicit generation/visibility policy below. It does not imply that an unsaved LSP buffer automatically changes the host TypeScript program.

#### 18.3.2 Protocol, documents and project snapshots

**LSP-04 — Actual protocol contract:** Select and pin an interoperable LSP baseline, initially the supported 3.17 capability subset, without describing it as the latest protocol. Use JSON-RPC LSP framing over stdio, with stdout reserved for protocol and stderr for redacted logs. Implement initialize/initialized, advertised capabilities, document synchronization, cancellation, shutdown and exit. A cancelled request still settles with a protocol-valid response. Support only advertised features and fall back when optional client capabilities are absent; do not reuse request cancellation codes as generic responses to every intervening edit. Select one diagnostic transport per negotiated session so push/pull support does not duplicate reports [S63].

**LSP-05 — Unsaved text and positions:** Maintain authoritative open-document buffers with monotonically versioned changes, ordered incremental edits and supported full-sync fallback. Analyze immutable request snapshots and reject stale diagnostics/actions when the document or relevant project state changes. Closing a buffer returns ownership to the saved file, clears/replaces obsolete diagnostics and releases overlay resources. Rust byte offsets must be converted to the negotiated LSP position encoding; support UTF-16 when required/defaulted. Test non-BMP Unicode, CRLF, multiline edits, undo, close/reopen and incomplete syntax. Parser recovery must not crash or turn unknown incomplete state into confidently asserted framework errors [S63].

**LSP-06 — Application and workspace isolation:** Resolve each document into its configured project/application roots, TS configuration, package exports, import aliases, route entries and target context. Support several Bun-workspace applications with independent route maps and equal IDs without contamination. Observe relevant source/configuration/lockfile/lazy-module changes, file renames/deletions and root removal; canonicalize identities without assuming path case or local `file:` URIs for every future host. Index configured reachable graphs with explicit dependency invalidation, not every file in every workspace. Preserve directly addressable lazy routes as roots. Bound index/cache ownership by client session, project options and dependency generations.

#### 18.3.3 Type information and generated-contract coherence

**LSP-07 — Bounded TypeScript semantic integration:** Reuse the existing generated-contract/semantic infrastructure where possible. If a Joinbud feature needs a TypeScript query unavailable through stable exported metadata, use a versioned, trusted TS semantic worker or a proven host adapter. Specify its TypeScript version, module resolution, snapshots, cancellation and lifecycle; count its process/memory cost. Do not assume access to an editor's internal `tsserver`, pass LSP to its different protocol, load arbitrary project plugins, or silently start an extra complete type checker merely to repeat ordinary TS diagnostics [S49, S62, S64]. Features requiring unavailable/currently stale type facts must say so or return no authoritative result.

**LSP-08 — Four distinct generations:** Distinguish unsaved document revision, Joinbud analysis generation, generated declaration/manifest generation, and executing runtime/build generation. The Phase 1 baseline analyzes unsaved local framework structure immediately, while ordinary app-bound typed completion follows the last successfully generated contract. An unsaved route/codec change that affects that contract is visibly pending until save and successful type generation. Do not suggest a new ID as a fully valid typed target while the host TS service still rejects it against an old map. Do not flush unsaved source to disk or rewrite generated/tracked files on every keystroke. A future/full live overlay mode is allowed only when the pinned adapter proves that virtual declarations reach the same TS service that supplies ordinary diagnostics in that editor. A private sidecar alone does not prove this. Failed generation keeps an explicitly stale last-good state; a missing initial contract is an actionable error, never an `any` map.

#### 18.3.4 Required framework editing features

**LSP-09 — Diagnostics with compiler parity:** Publish stable Joinbud rule codes, severity, authored ranges, related locations and explanation links. On the same saved input/options/tool version, shared framework rules must agree with CLI/compiler results; diagnostic timing during incomplete editing may differ under a documented policy. Required coverage includes duplicate route IDs, unsupported analyzed configuration/import patterns, incompatible static routing contracts and supported statically proven DI/compiler violations. Separate certain errors from unknown dynamic behavior. An overrideable provider, conditional JSX outlet or arbitrary closure must not receive a fabricated global proof. Type errors already owned by TypeScript and style rules owned by Biome are not republished as competing Joinbud errors. Runtime-only failures remain runtime diagnostics.

**LSP-10 — Completion and hover:** Supply context-aware route-ID/outlet suggestions where the configured static graph and generation policy support them, and hover details for effective paths, inherited parameters, query input/output contracts, known execution lanes and declared provider ownership. Reuse TSDoc and checked metadata for API explanations. Preserve normal TS completions, auto-import behavior and user snippets through tested host arbitration; do not match arbitrary strings or every similarly named function. Do not promise runtime-derived schema fields, dynamic injection choices or arbitrary computed route names as statically known. When information is pending/unsupported, show that state without inventing types or silently widening values.

**LSP-11 — Navigation and references:** Provide authored-source definition navigation from recognized route-ID literals and supported Joinbud contract references, plus references within the configured analyzed application graph. Handle lazy files, aliases, source-map revisions and generated declaration origins. Prefer the maintained source declaration to a generated output when the origin map is valid. Display the actual bounded reference scope; dynamic/external consumers cannot be claimed absent. Do not execute lazy modules, application factories, guards or resolvers to discover locations. Ordinary TS symbol operations remain with the TypeScript service.

**LSP-12 — Explicit, safe edits:** Provide explainable code actions for verified framework diagnostics and an explicit Joinbud route-ID refactor for supported static declarations/references. Preview edits through the host, use versioned workspace edits, revalidate project/document generations, and refuse ambiguous or stale edits. Never replace every equal string, edit generated artifacts as the authoritative source, or claim persisted/external consumers were migrated. Unknown dynamic references require a scoped result or safe refusal. Ordinary TypeScript symbol rename must continue working; do not advertise a broad competing rename provider. Renaming a declaration ID is not automatically a URL-path migration or an outlet-ownership change. No edit is applied merely because a diagnostic was computed.

For example, navigating from a recognized `'invoice.items'` literal should lead to its lazy feature declaration and show the effective path and query contract. Two declarations with the same ID in one application should produce a framework diagnostic with both source locations. The same ID in a different configured application is valid. These are behavioral acceptance examples, not executed editor results.

#### 18.3.5 Highlighting and provider coexistence

**LSP-13 — Highlighting layers:** Retain the existing TypeScript/TSX grammar and language identity. Distinguish grammar-based syntax coloring, semantic-token classification and theme styling. Joinbud diagnostics supply meaningful ranges and squiggles; additional semantic colors or inlay hints are capability-gated enhancements. Do not force particular colors or replace ordinary TS classification with a sparse Joinbud token stream. A semantic-token mode may ship only after a host-specific ownership/composition fixture proves normal TS highlighting survives. The required default is ordinary TSX highlighting plus framework diagnostics and hover. Zed's combined semantic mode overlays Tree-sitter; that alone does not prove safe merging between multiple language servers [S68, S72].

**LSP-14 — Per-feature ownership:** Maintain a tested ownership matrix for each supported editor/version and feature. Multiple language providers do not have a universal merge rule: completion, rename, formatting and semantic tokens can select or prioritize providers differently [S67]. Restrict selectors/triggers to supported contexts, suppress duplicate results, return no result outside ownership and preserve fallback behavior. Do not register Joinbud formatting/range-formatting providers; Biome owns formatting. Disable conflicting default formatter behavior through documented, user-controlled settings, not silent global changes. Where a host cannot safely present a feature additively, use the explicit Joinbud command or mark that enhancement unavailable rather than taking over ordinary TypeScript behavior.

#### 18.3.6 VS Code, Zed and binary distribution

**LSP-15 — Thin tested host adapters:** VS Code receives a TS/JS extension using a compatible pinned language client to start the native executable with structured arguments. Its built-in TS support remains enabled. Zed receives an extension registering Joinbud for the existing TypeScript/TSX identities and returning the native executable command; retain its selected TS server. Binary settings alone do not establish a new registered Zed server. Use opt-in/Joinbud-project activation where supported and prove the chosen minimum host version; installing the adapter must not unexpectedly analyze unrelated TS projects. The Zed procedural adapter follows the explicit PH-04 tooling-only exception, not a second analyzer. Pin/test host APIs and adapter capabilities instead of claiming every editor that advertises LSP behaves identically [S66, S69–S71].

**LSP-16 — Platform and process packaging:** Distribute verified prebuilt native LSP/CLI binaries for the tested platform matrix, with an explicit source-build route and clear version mismatch/missing-binary status. Use a configured trusted executable or deterministic packaged resolution, structured argv and bounded restarts; do not invoke a shell with workspace-provided command text. Native compilation is not proof of editor compatibility. Test the initial macOS ARM64 and Linux x64 targets under section 22.1; Windows and remote combinations require their own evidence. A desktop/remote extension can launch on its execution host; browser-only VS Code does not gain native child-process support from LSP. No Phase 1 WASM server fallback is permitted [S75, S76].

The Zed adapter lives under `editors/zed` in a separate or explicitly excluded Cargo workspace, with a dedicated locked build and explicit `build:editor-adapters` task. A root native `cargo build --workspace`, a default app build and native LSP installation must not require its WASM target. It contains registration, command/configuration translation and startup only; it may not depend on Joinbud compiler, analyzer, runtime or compute crates. The current documented host target is `wasm32-wasip2`; pin the tested Zed/API/target combination and recheck at implementation kickoff [S71]. Package/scanner checks inspect this exact exception and reject leaks into ordinary runtime or compiler distributions.

#### 18.3.7 Responsiveness and safe project inspection

**LSP-17 — Incremental performance and lifecycle:** Reuse parsed/binding/index results for unaffected files; debounce and coalesce superseded work without withholding interactive results indefinitely. Bound worker queues, caches, document snapshots, process restarts and retained dependency generations. Complete cancelled requests and discard stale results; release roots, overlays and owned semantic workers on close/shutdown. Measure cold startup/indexing, warm edit-to-diagnostic delay, completion/hover latency, CPU, idle/peak memory and cancellation under a fixed project corpus. Compare normal TypeScript editing with Joinbud enabled and disabled, including any semantic-worker cost. Set evidence-based budgets before 1.L4 release; Rust and a separate process do not establish zero editor overhead or a guaranteed speedup.

**LSP-18 — Trust and read-only analysis:** Respect each host's workspace/worktree trust model and do not bypass restricted executable settings. Static inspection must not run application config modules, providers, guards, resolvers, migrations or build hooks. Read supported declarative configuration and import metadata; unsupported executable configuration requires an explicit reviewed mode or a diagnostic. Merely opening a project must not install targets, modify toolchains, download unpinned binaries, apply fixes or send source/values to a remote service. Follow existing local tool installation authority, document intentional downloads, redact logs and keep telemetry off unless explicitly enabled. Hover markup and diagnostic links must not grant arbitrary command execution from untrusted source comments [S73, S74].

#### 18.3.8 Documentation, proof and later compute phases

**LSP-19 — Real host evidence and documentation:** Fumadocs must explain installation, activation, TypeScript/Biome coexistence, native binary selection, generation-pending states, supported diagnostics/refactors, host capability differences, restart troubleshooting, trust and the Zed adapter boundary. Required tests include protocol replay, Unicode/edit races, CLI parity and actual VS Code/Zed workflows on the stated supported host matrix. A mocked LSP client or generated `.d.ts` file alone does not prove editor integration. Standard APIs must remain usable with the Joinbud adapter disabled. Keep an explicit capability matrix; unsupported optional tokens/live overlays remain labelled unavailable while mandatory core features must pass. No marketplace publication is required merely to prove local extension installation.

**LSP-20 — Phase extensions:** Phase 2 adds Rust Compute export/ABI diagnostics, generated-binding origin navigation and coherent native build/contract status. Phase 3 adds equivalent Go bridge metadata. Cooperate with rust-analyzer and gopls for their language semantics; do not duplicate those servers or claim cross-language rename is safe merely because source locations exist. Generated bindings remain derived output. Each later integration preserves the Phase 1 editor baseline, adds its own generation/ownership/latency fixtures and does not add a native compute toolchain requirement to applications that do not use it.

## 19. Performance and benchmark protocol

### 19.1 What must be measured

The Rust compiler and optional native computation are separate hypotheses. Rust build tooling may reduce transform time, while producing equivalent JavaScript runtime behavior. Optional compute may accelerate a sufficiently large calculation while increasing download, startup, transfer and memory costs. Every report must show both gains and regressions; a faster kernel call alone does not establish a faster application.

**PERF-01:** No speed claim from illustrative graphs, source function counts, synthetic percentage estimates or language reputation. Measurements must use the actual implementation and publish raw data.

| Layer | Required metrics |
| --- | --- |
| Runtime kernel | Read/write/derived update latency, allocations, observer fan-out, cleanup and retained memory. |
| DI | Cold creation, cached lookup, nested scope lookup and disposal; allocation versus lookup measured separately. |
| React | Input-to-visible-update latency, component calls, commits, DOM mutations, long tasks and frame responsiveness. |
| Forms | Typing, append/remove/reorder latency; validation CPU and UI renders separately; memory by control count. |
| Compiler | Cold transform/build, warm transform, cache-hit correctness, incremental rebuild, peak RSS and CPU. |
| HMR | Save-to-diagnostic and save-to-usable-update times; state preservation and abandoned-build behavior. |
| SSR | TTFB, shell/stream completion, throughput under controlled concurrency, p95 latency, peak/request memory. |
| Hydration | CPU/time to interactive boundaries, mismatch count, duplicate requests and transferred bytes. |
| Router | Match/URL generation, guard/data/import/commit stages, navigation readiness, cancellation, initial/lazy bytes, typegen/editor latency, history/outlet correctness and retained owner memory. |
| Language server/editor | Native startup/index time, unsaved edit-to-diagnostic and completion/hover latency, cancellations, cache/process memory, idle CPU, generated-contract visibility and provider coexistence. Count TS semantic helpers and adapter costs separately from app runtime. |
| Compute | Cold download/compile/instantiate, warm marshalling, queue time, kernel time, return transfer and disposal. |
| Distribution | Client JS, WASM and bridge raw/gzip/Brotli bytes; server artifacts; installed tooling size, each separately. |

### Figure 13 — Cost breakdown for a compute result

```mermaid
flowchart TD
  Request["Input available"] --> Cold{"Module initialized?"}
  Cold -->|No| Init["Fetch, compile and initialize"]
  Cold -->|Yes| Transfer["Encode or transfer input"]
  Init --> Transfer
  Transfer --> Queue["Queue and compute"]
  Queue --> Result["Decode result and publish signal"]
  Result --> Render["React commit and visible result"]
```

The sum of these costs is the user-facing path. Worker execution may improve responsiveness without reducing total wall-clock computation time; report both.

### 19.2 Baseline variants

| Variant | Purpose |
| --- | --- |
| B0: idiomatic React state + composition | Lightweight local-state reference. |
| B1: optimized React + selective external-store subscriptions | Fair selective-update baseline; avoid benchmarking only a deliberately broad Context broadcast. |
| J1-E: Joinbud explicit hooks, Phase 1 | Runtime overhead and architectural benefit without compiler sugar. |
| J1-C: Joinbud compiler mode, Phase 1 | Incremental compiler and automatic tracking overhead/benefit. |
| J1-R-OFF | Signals/DI/forms consumer with router unused: no router chunks, manifests, history listeners or server handler initialization. |
| J1-R / R-BASE | Joinbud routing versus an explicitly specified equivalent routing implementation; match layouts, checks, data latency, outlet behavior, validation and UI work. Unsupported cross-router features are reported separately rather than omitted from only one side. |
| J2-OFF: Phase 2 packages, compute disabled | Verify unchanged earlier-phase application footprint and behavior. |
| J2-TS / J2-WASM | Same algorithm/data/output, TS versus Rust; separate sync, worker, cold and warm runs. |
| J3-OFF: Phase 3 packages, Go disabled | Verify no Go dependency or browser overhead on earlier paths. |
| J3-Go | Same contract/workload, Go process/browser targets measured independently. |

Optional ecosystem comparisons can include Preact Signals, Zustand and Redux Toolkit using supported, optimized equivalent implementations and pinned versions. Angular comparisons are separate-framework reference studies, not evidence about Joinbud's incremental React overhead. No benchmark may change validation rules, virtualized rows, caching, data size or output work for only one candidate.

J1-E versus J1-C measures the cost/benefit of different integration modes. A Vite-only or compiler-disabled control also changes work performed. Neither proves a causal Rust-versus-TypeScript compiler speedup. Such a claim requires semantically equivalent transforms implemented in both languages with the same inputs/output checks; otherwise report absolute Rust timings and incremental integration cost only.

Router integration is a separate feature dimension. Freeze a routing-equivalence specification before comparing libraries, and record unmatched capabilities rather than claiming a blanket winner. Compare route-generation work separately from runtime matching/navigation. A router-enabled application must not be compared with a router-free page to claim improved navigation efficiency.

### 19.3 Frozen scenarios

| ID | Scenario | Controlled workload |
| --- | --- | --- |
| B-SIG | Dynamic and diamond dependency graph | Equal writes, changing branches, batch writes, 1/100/10,000 consumers. |
| B-DI | Scoped service graph | 1/10/100 depth and repeated lifecycle creation/disposal. |
| B-REACT | Deep leaf update | 100-level synthetic path and 1,000 mounted nodes; stable props, separate parent-update scenario. |
| B-FORM | Nested invoice editor | 10/100/1,000 editable controls; same validators, fields, DOM and interaction trace. |
| B-ARRAY | Nested structure edits | Add/remove/reorder, stale async validation, 1,000-row metadata retention. |
| B-SSR | Concurrent personalized pages | Fixed fake/backend latency; 1/10/100 concurrency; stream abort scenario separately. |
| B-HYD | Deferred boundaries | Live updates before late hydration; recoverable errors counted. |
| B-BUILD | TS application corpus | Fixed module/LOC graph, same production options and native daemon on/off path. |
| B-HMR | Edit trace | TSX, CSS, service, schema, Rust implementation/signature, Go package edits as relevant. |
| B-COMPUTE | Bulk transform/aggregate | 1,000/100,000/1,000,000 values; include transfer overhead and validate outputs. |
| B-DCE | Dead callers and dynamic roots | Exact fixtures from section 21 with artifact inspection. |
| B-MEM | Repeated lifecycle and replacements | Mount/unmount, request completion/abort and 100+ HMR generations. |
| B-ROUTE | Route recognition and typed URL creation | Fixed route count/depth, primary/named branches, wildcards, params/query and cold/warm manifests. |
| B-NAV | Navigation and cancellation | Equivalent guards/resolvers/delays/lazy bytes; accepted, denied, superseded and failed transitions; stage timings and final visible result. |
| B-OUTLET | Multi-outlet/history behavior | Open/close, preserved siblings, direct links/refresh, blocked POP, focus/scroll and repeated owner cleanup. |
| B-ROUTE-SSR | Router server/document data | Same document/data targets, preflush outcomes, transfer bytes, concurrent request isolation and hydration generations. |
| B-TYPEGEN | Route type/compiler/editor work | Fixed explicit/lazy/file graph; initial and incremental generation, TS diagnostics/completions, source-map freshness and output sizes. |
| B-LSP | Interactive framework analysis | Fixed TSX/route/service corpus, Unicode edit trace and multi-app roots; startup, warm diagnostics/completion/hover, cancellation and retained memory with normal TS support held constant. |
| B-EDITOR | Actual host integration | Pinned VS Code and Zed runs; equivalent saved/unsaved/generation transitions, diagnostics/refactors, normal TS/Biome behavior and adapter enable/disable controls. |

### 19.4 Reproducibility

Editor reports compare the same editor, TypeScript service, Biome configuration, project corpus and source/contract generation with the Joinbud adapter enabled versus disabled. Report typegen wait separately from analysis latency, and include every added semantic process. Do not compare different editor defaults or drop normal TS features from one candidate to obtain an apparent speedup. Establish editor latency/memory/CPU budgets during 1.L0 and ratify measured limits before 1.L4; missing measurements are not zero overhead.

**PERF-02:** Save benchmark schema version, scenario checksum, seed, source SHA, tag, lockfile hashes, exact toolchain/browser versions, OS/CPU/RAM, power mode, target/features, build flags, cache state, concurrency, dataset size and output checksum.

**PERF-03:** Use production builds for runtime performance and development builds for HMR. Keep Strict Mode enabled for correctness, but do not use its extra development work as production timing. For short microbenchmarks use sufficient inner repetitions to overcome timer noise. Use at least 30 paired independent measurements for comparative summaries; tail-latency claims require a larger recorded sample, normally at least 100 observations. Publish median, p95, spread/confidence estimate and raw values; never only the best run.

**PERF-04:** Alternate/randomize variant order. Separate cold and warm caches and record what was actually cleared. A clean browser profile is not proof of a cold OS/CDN cache. Use the same hardware/workload and equivalent optimization when comparing tags.

**PERF-05:** Run (a) frozen historical toolchains to reproduce released results and (b) paired same-toolchain controls where source compatibility permits. Attribute dependency upgrades separately. A later phase with more features is not automatically an apples-to-apples performance comparison.

### 19.5 Initial budgets and regression policy

The following are **design budgets, not measured results**. Confirm or amend them with an ADR at the first working baseline, before representing them as public targets.

| Gate | Initial requirement |
| --- | --- |
| Phase 1 application compute overhead | Exactly zero compute/WASM/Go artifacts and initialization in app/docs/runtime/compiler/native-LSP paths; PH-04 isolates and separately reports the Zed registration adapter. |
| Compute disabled in later phases | Zero additional compute-related client bytes/workers/network requests. |
| Core browser increment | Provisional <=15 KiB gzip for signals + DI + explicit React adapter, excluding React/React DOM and optional modules; measure a defined consumer fixture. |
| Optional forms increment | Provisional <=20 KiB gzip excluding external schema library and UI toolkit, for a defined nested-form fixture. |
| Optional router increment | Measure a separate baseline after 1.R1/1.R3; pin an evidence-based budget before release. Router-disabled fixture has zero additional router chunks, history listeners, server handlers or third-party router dependencies. The existing core/forms budgets do not silently absorb this subsystem. |
| Correctness | Zero known request leakage, hydration mismatches in fixtures, stale validation misattachment or under-linked exports. |
| Long-lived memory | No unbounded retained growth after settled cleanup; test repeated work and report GC/noise methodology. |
| Earlier-phase regression | Investigate a reproducible slowdown above the larger of 5% or measured noise on frozen core scenarios. Do not relabel a regression an improvement. |
| Unrelated HMR | TS/CSS trace with unchanged required compute exports/ABI/configuration contains no application Cargo/Go build invocation. Compare latency against Vite-only control. |
| Heavy compute | Worker mode avoids running the heavy kernel on the UI thread; report input-to-result time and responsiveness separately. |

Size budgets are evaluated after native runtime stripping and source-map separation, with consistent compression. If correctness requires exceeding a budget, record evidence and a scoped decision; do not introduce unsafe DCE, fewer validation rules or hidden dependencies to satisfy it. No universal Rust/Go WASM size or HMR-millisecond budget is assumed before a prototype.

## 20. Branches, iterations and release gates

### 20.1 Branch policy

Use phase integration branches while keeping changes reviewable:

| Branch/tag | Purpose |
| --- | --- |
| `main` | Most recently accepted phase plus reviewed fixes. |
| `phase/1-foundation` | Phase 1 integration; branched from the agreed initial repository baseline. |
| `phase/2-rust-compute` | Branched from the accepted Phase 1 checkpoint. |
| `phase/3-go-compute` | Branched from the accepted Phase 2 checkpoint. |
| `feat/p1-...`, `feat/p2-...`, `feat/p3-...` | Short-lived iteration work, reviewed into its phase branch. |
| `bench/p0-react-baseline` | Immutable baseline tag, not an accumulating development branch. |
| `bench/p1-foundation`, `bench/p2-rust-compute`, `bench/p3-go-compute` | Immutable accepted benchmark tags pointing to exact SHAs. |

Do not rely on a moving branch name for measurements. Tag names are proposed conventions; existing repository policy takes precedence if it preserves immutable comparable checkpoints. Never force-update published benchmark tags. Use worktrees to run comparisons without resetting the owner's working tree. Patch backports receive new tagged checkpoints and retain original reports.

### Figure 14 — Phased lineage and immutable measurements

```mermaid
flowchart TD
  Base["Baseline commit and benchmark tag"] --> P1["Phase 1 integration"]
  P1 --> G1["Accepted Phase 1 tag"]
  G1 --> P2["Phase 2 integration"]
  P2 --> G2["Accepted Phase 2 tag"]
  G2 --> P3["Phase 3 integration"]
  P3 --> G3["Accepted Phase 3 tag"]
  Base -. "frozen scenarios" .-> Compare["Paired benchmark reports"]
  G1 -. "reproduce" .-> Compare
  G2 -. "compare" .-> Compare
  G3 -. "compare" .-> Compare
```

### 20.2 Phase 1 iterations — foundation, routing and editor tooling

Each iteration produces code, fixtures, source/API documentation, passing section 5.4–5.7 quality reports, measured evidence where applicable, and a brief peer review. Documentation and formatting are completion conditions for every iteration. These are ordered work units, not calendar estimates. Parallelize independent tasks after their shared contracts are stable.

| Iteration | Work and outputs | Depends on | Exit evidence |
| --- | --- | --- | --- |
| **1.0 Workspace and baseline** | Inspect target repo; install PRD as docs; Bun/Cargo manifests; lock toolchain/quality-tool versions; minimal React/Vite baseline; native compiler hello/protocol; Biome, native format/lint, separate TS checks; initial Fumadocs app, TSDoc/API-model coverage and example fixtures; nonmutating CI and phase scanner; compatibility/ADR decisions. | Repository path/authority. | Clean locked install; baseline app; Rust CLI smoke test; working quality commands with representative failing fixtures; Fumadocs build/preview with initial public inventory and conformance fixture; verified docs hosting/search mode; no app/docs/compiler WASM or Go dependency path; explicit PH-04 audit plan; baseline report/tag. |
| **1.1 Reactive kernel** | Signals, lazy computed, linked state, synchronous tracking/untracking, equality, batching, scope and effect scheduler. | 1.0. | Dynamic/diamond graph, equal-output, error/cycle, cleanup and batching fixtures; microbench harness. |
| **1.2 Functional DI** | Descriptors/tokens/providers, hierarchy, owner-context resolution, activation/disposal protocol, overrides/multi, test scopes. | 1.1 ownership contract. | Independent scopes, cycle/error and lifecycle tests; no class/reflection API. |
| **1.3 React explicit adapter** | Context, hooks, external-store snapshots, tentative/committed ownership; counter-tree fixture; SSR snapshot prototype. | 1.1–1.2. | Strict Mode, abandoned render, subscriptions, multiple roots, prop freshness; no side effects during render. |
| **1.4 Forms and validation** | Recursive nodes, atomic/container distinctions, stable arrays, metadata/baseline, Standard Schema/Zod, cross-field/async validation, accessible bindings, nested invoice demo. | 1.1–1.3. | Full nested CRUD/reorder/reset and stale validation suite; keyboard/IME tests; field-versus-aggregate measurements. |
| **1.5 Resources and state modules** | Resource ownership/cancellation, scoped caching, stores/collections, fetch adapter, optional observable interop. | 1.1–1.3. | Latest-result correctness, no speculative fetch, explicit mutation semantics, key-level subscription tests. |
| **1.6 SSR/hydration and RSC fixture** | Request adapters, safe codecs, scope keys, streaming completion/abort, delayed hydration registry, one pinned RSC host. | 1.3–1.5. | Concurrent requests; matching HTML; late boundaries; no duplicate valid preload; server-only import tests. |
| **1.7 Rust transforms and Vite plugin** | Binding-aware instrumentation, safe subset lowering, source maps, native process cache/protocol, React Compiler compatibility fixture, conservative TS/DI analysis. | 1.0, 1.3, proven runtime contracts. | Compiler/runtime parity; unsupported syntax diagnostic; fresh props and suspension tests; no WASM fallback. |
| **1.8 CLI, HMR and tooling** | Stable commands, scaffold, overlay, compatible service/form refresh, inspect reports, DevTools minimum, package exports/declarations, Bun TS-server package proof. | 1.4–1.7. | Fresh consumer app install/build; last-good generation; process cleanup; isolated TS/CSS HMR; clean deployment smoke test. |
| **1.9 Foundation release** | Independent review, memory/concurrency/browser matrix, bundle audit, reproducible benchmark comparisons, package-wide documentation/quality audit, routing release evidence and Fumadocs installation/search/navigation/example checks. | 1.0–1.8, 1.R0–1.R6 and 1.L0–1.L4. | All applicable Phase 1 acceptance cases A-01–A-96; complete runtime/router/editor/docs coverage; resolved blocking findings; immutable Phase 1 checkpoint and report. |

The compiler protocol/scaffolding starts at 1.0; automatic syntax arrives after the runtime's correctness contracts. Compiler preparation and forms work may run concurrently, but transformed behavior cannot be signed off against a nonexistent adapter.

#### Required Phase 1 routing track

The `1.R*` identifiers are stable routing work-item IDs, not fractional versions or a later phase. They preserve the previously documented 1.0–1.9 foundation IDs. This track is required for the 1.9 release and may proceed in parallel only where its dependencies permit. Iteration 1.0 registers its ADRs, typed-contract bootstrap plan and benchmark fixtures; it does not claim to implement the router during workspace setup.

| Iteration | Work and outputs | Depends on | Exit evidence |
| --- | --- | --- | --- |
| **1.R0 Routing contract and fixtures** | Record URL-tree grammar/encoding, pathless-owner disambiguation, first-complete matching, query codec, scope/guard order, navigation result/history policy and versioned server protocol ADRs. Define representative explicit/lazy route corpus, supported discovery subset, typegen bootstrap and comparison baseline. | 1.0; section 8A. | Approved contracts and positive/negative fixture inventory; no unresolved parser/ownership ambiguity handed to core code; meaningful route-generation/check entry points. |
| **1.R1 Headless router and URL/history model** | Matching, route IDs, nested/componentless nodes, wildcards, URL tree parse/serialize, query codecs, typed target correlation, browser/memory/server location adapters and attempt identity. | 1.R0, 1.1. | Recognition/round-trip/property fixtures; explicit error categories; valid/invalid type targets; bounded redirect/history behavior. |
| **1.R2 DI navigation pipeline** | Candidate/current contexts, owner-scoped functional guards, parent-dependent resolvers, staging for retained scopes, cancellation, resource authority, confirmation token contract and accepted snapshot publication. | 1.R1, 1.2, 1.5. | Denied/superseded work cannot mutate committed state; scoped guard ordering; stale-result rejection; no premature draft destruction. |
| **1.R3 React outlets and lazy features** | Provider/links/hooks; primary/named outlets and namespaces; lazy definitions/components; invoice leave UI; owner keys/reuse; focus/scroll/accessibility and commit leases. | 1.R2, 1.3, 1.4. | Nested/secondary route workbench; Strict Mode/Suspense/replay; dirty forms; direct URL and POP fixtures; failed lazy loads and abandoned owners. |
| **1.R4 Router server protocol and hydration** | Initial document preparation plus server navigation/data requests, server-only entry isolation, status/redirect policy, manifest generations, route/outlet transfer and streaming cleanup. | 1.R3, 1.6. | Direct protected handler calls checked; concurrent request isolation; preflush status/redirects; delayed hydration and incompatible generations; no RSC overclaim. |
| **1.R5 Rust route tooling and authoring** | Production static graph analysis, per-app generated targets/callback types, editor completion/type diagnostics, source mappings, bounded optional file-convention module, scaffold and coherent route HMR. | 1.R0–1.R1, 1.7; may parallel 1.R2–1.R4. | No eager lazy imports; no inference cycle; changes/removals invalidate correctly; route-map freshness; explicit dynamic-config diagnostics; file/explicit parity. |
| **1.R6 Routing hardening and evidence** | Integrated A-54–A-80 as applicable, route-disabled footprint, route benchmarks, server/browser matrix, generated API docs and independent review. | 1.R1–1.R5 and 1.8. | Complete route acceptance evidence, reproducible comparison reports, bounded history/scope memory and no unresolved blocking correctness finding. |

File-convention authoring is optional for application consumers but its bounded supported module is a Phase 1 deliverable in 1.R5. Both authoring forms feed one router. The pinned RSC fixture in 1.6 does not prove full first-party router/RSC compatibility; each advertised combination requires its own evidence.

#### Required Phase 1 language-server track

The LSP is delivered alongside compiler/routing tooling in Phase 1. Early document/protocol prototypes do not need completed runtime APIs, but final diagnostics and host evidence depend on those APIs and generated contracts. The following track is mandatory for 1.9 and does not renumber existing iterations.

| Iteration | Work and outputs | Depends on | Exit evidence |
| --- | --- | --- | --- |
| **1.L0 Editor contract and host prototypes** | Define feature ownership, protocol subset, source snapshots, generated-contract visibility, executable/trust policy and VS Code/Zed compatibility. Prototype both host registrations and PH-04 isolation. | 1.0; coordinate route contract with 1.R0. | Host constraints demonstrated; supported capability/generation contract recorded; no assumed provider merging or hidden WASM analyzer; baseline corpus and measurements selected. |
| **1.L1 Native server and analysis sessions** | Implement reusable Rust analysis entry points, actual LSP stdio/lifecycle, document overlays/positions, cancellation, project resolution and bounded incremental caches. | 1.L0 and the shared compiler-analysis contract; may precede complete 1.7. | Protocol/Unicode/change-race fixtures, saved-input CLI parity, restart/shutdown cleanup and isolated project sessions. |
| **1.L2 Framework editing features** | Add supported route/DI/form/compiler diagnostics, completion/hover, source navigation/references and explicit safe actions/refactors; implement contract-generation visibility. | 1.L1, applicable 1.2–1.5 APIs and 1.R5 contracts; components may proceed as prerequisites stabilize. | Positive/negative real-project fixtures, no fabricated runtime proofs, valid source edits and correct host TS contract freshness. |
| **1.L3 VS Code and Zed adapters** | Integrate the native server, selectors/activation, TS/Biome coexistence, settings/status, explicit actions, native distribution and isolated Zed host shim. | 1.L1; may run alongside 1.L2, with feature acceptance after 1.L2. | Actual local editor workflows on the support matrix; ordinary TS behavior preserved; no grammar/formatter takeover; PH-04 audit passes. |
| **1.L4 Editor hardening and release evidence** | Complete A-81–A-96 as applicable, bounded resource/performance measurements, Fumadocs guides, fresh installs and independent review. | 1.L2, 1.L3, 1.8 and 1.R5. | Both mandatory editor integrations pass, optional enhancements are labelled accurately, tool isolation is proven and benchmark/raw evidence is retained. |

The native LSP/analysis never waits for Phase 2 application compute. Additional semantic colors or completely live virtual TS declarations remain capability-gated enhancements; they cannot be advertised without host evidence. Required diagnostics/navigation/completion and the baseline pending-contract policy still ship in Phase 1.

### 20.3 Phase 2 iterations — Rust Compute

| Iteration | Work and outputs | Exit evidence |
| --- | --- | --- |
| **2.0 Contract and liveness prototype** | Versioned compute IR; Rust eligible exports; safe TS virtual bindings; bundler liveness fixtures and generated app entry proof. | Dead TS wrappers eliminate exports; public/escaped references retained; no-output case; pinned manifest design reviewed. |
| **2.1 Typed Rust bridge** | Restricted type/codecs, documented generated `.d.ts`, source-doc/ABI propagation, errors, bigint/ranges, crate resolution, lazy WASM initialization. | Contract tests from TS/JS; deterministic documentation generation and declaration coverage; rejected unsupported types; concurrent first-load deduplication. |
| **2.2 Consolidated production build** | Two-pass generation, final manifest validation, one Rust artifact per target/config, linker/WASM optimizer and cache hashing. | Dead-service/branch fixtures; same-source server/client separation; artifact inspection; build-generation coherence. |
| **2.3 Background execution** | Worker transport, bounded queue, cancellation levels, buffers, instance ownership, generation-bound handles. | Responsive UI under load; stale result rejection; explicit transfer/detachment; bounded memory. |
| **2.4 Resource and SSR integration** | Compute resource adapter, server WASM execution, result transfer, deterministic codecs and client lazy loading. | No duplicate initial computation; exact integer/error parity; request isolation. |
| **2.5 Native server adapter** | Optional tested Node-API/process implementation and Bun compatibility; deployment packaging matrix. | Clean-machine/OS/runtime tests; documented unsupported targets; restart policy. |
| **2.6 Compute HMR** | Stable proxies, staged artifact/ABI publication, newest-generation ordering, safe query recomputation and mutation non-replay. | Rapid saves, failure rollback, signature break, active jobs and native-handle migration rejection fixtures. |
| **2.7 Release and comparison** | Core disabled-feature audit, cold/warm/worker/native measurements, independent review and release documentation. | Phase 2 criteria; no regression hidden; Phase 1 compatibility retained; accepted checkpoint/tag. |

A native-server adapter may remain explicitly unavailable for a target that fails compatibility while the browser/server-WASM path ships. Do not describe that unavailable target as supported. The release report distinguishes required portable capability from optional target capabilities.

During 2.1/2.6, extend the existing language server with versioned Rust bridge/ABI diagnostics and source origins under LSP-20; validate against generated bindings and cooperate with rust-analyzer. This does not establish arbitrary cross-language rename. Phase 2 editor claims require their own A-96 evidence.

### 20.4 Phase 3 iterations — Go Compute

During 3.0/3.3, extend the existing language server with Go contract/source-origin metadata and A-96 fixtures while retaining gopls ownership of Go semantics. No Go dependency is added to the Phase 1 editor or a Go-disabled application.

| Iteration | Work and outputs | Exit evidence |
| --- | --- | --- |
| **3.0 Go contract frontend** | Go module workspace, parser/type analyzer, generated shared IR, contract/error/precision/doc mapping; phase-gated gofmt, vet, exported-doc coverage and examples. | Rust/Go conformance and doc-propagation fixtures; Go quality gates fail representative defects; no new Go requirement for earlier-phase paths. |
| **3.1 Go server process adapter** | Framed protocol, bounded processes/tasks, lifecycle, cancellation, authorization context handling and restarts. | Crash/recovery, overload, revision and exact bigint transport tests. |
| **3.2 Browser Go WASM** | Generated app entry, matching JS runtime, consolidated output, native liveness, worker loading; TinyGo only as separately approved target. | Browser runtime bootstrap, no WASI confusion; measured bytes/memory/startup; unsupported dependencies diagnosed. |
| **3.3 Go hot replacement and SSR** | Package-cache-aware builds, worker generations, typed contract updates, result transfer. | Previous-good build, stale result, non-replay, request/hydration parity tests. |
| **3.4 Polyglot release** | Full compatibility, optional-dependency isolation, binary packaging investigation and comparisons. | Go-off zero overhead; source/toolchain recorded; independent review; accepted Phase 3 tag. |

### 20.5 Release gate checklist

A phase is complete only when: required behaviors pass, including the entire applicable routing and language-server tracks for Phase 1; formatting/lint/type/doc/example gates in section 5.7 pass without modifying tracked source; public exports, interface members and generated contracts have complete applicable documentation coverage; published examples reflect actual supported APIs; declared supported platforms have evidence; no unresolved critical/high correctness issues remain; bundle/footprint audits pass or have an explicit documented decision; reproducible benchmark artifacts and raw data exist; API/ADR documents match implementation; and peer review has examined the phase's actual implementation and documentation quality.

The peer review delivered with this PRD reviews the **specification**. It does not satisfy the future implementation-release review requirement.

## 21. Acceptance suite

These are required meaningful tests, not a requirement to test every private helper. The agent must implement behavioral, property, integration, differential and browser tests where they resolve a real risk. Avoid snapshot-only tests that simply mirror generated code.

### 21.1 Foundation tests

| ID | Scenario | Pass condition |
| --- | --- | --- |
| A-01 | Phase 1 application/native-tool WASM isolation | Default app/docs/runtime/compiler/native-LSP dependency/output/network checks find no WASM or compute initialization and need no Go or WASM target. The exact Zed host adapter is separately audited under PH-04/A-92; no other exclusion applies. |
| A-02 | Scoped DI ownership | Same owner returns same instance; child override and separate editor roots return independent instances. |
| A-03 | Owner resolution | Parent-owned factory never captures a descendant-only provider accidentally. |
| A-04 | Failed/cyclic factories | Deterministic error path; no half-published instance or duplicate disposal. |
| A-05 | Strict Mode and abandoned render | No leaked resource/subscription, use-after-disposal or speculative initialization, including first lazy resolution inside an already active ancestor; replay/finalization need no fictional final-unmount flag. |
| A-06 | Deep leaf update | Only subscribed selected values publish changes; controlled ancestor fixture has no signal-caused render. |
| A-07 | Dynamic tracking | Branch change drops old dependencies; untracked read never subscribes. |
| A-08 | Computed equality/diamond | Consistent derived result; unchanged selected output does not notify value consumers. |
| A-09 | Batch exceptions and nesting | Updated state remains, tracking/batch contexts restore, notifications follow documented semantics. |
| A-10 | Fresh props/concurrent rendering | Latest committed props displayed; abandoned props never leak through shared computed state. |
| A-11 | Generated Hooks | Unsupported loops/conditionals/early-return patterns diagnosed; alias/shadowing handled correctly. |
| A-12 | Resource races | Cancel/replace/dispose prevents obsolete success/error/loading publication. |

### 21.2 Forms and SSR tests

| ID | Scenario | Pass condition |
| --- | --- | --- |
| A-13 | Recursive shapes | Arrays of scalars/groups/arrays and nested subgroups behave under one engine; atomic arrays remain one field. |
| A-14 | Append/remove/move/swap | Values, stable IDs and metadata follow declared semantics; removed subtrees release work. |
| A-15 | Reconcile and reset | Duplicate keys rejected; metadata truth table for user edit/revert, program load, save and reset passes; stale handles cannot mutate reconstructed same-ID nodes. |
| A-16 | Async validation after reorder or failure | Old paths/rejections never attach to another row; throws, rejection, cancellation and timeout settle pending without starving siblings or becoming success. |
| A-17 | Schema transform | Editable input preserved; submit receives parsed output of the same validated revision. |
| A-18 | Submission during edits | Superseded validation does not submit mixed data; late save does not mark newer edits pristine. |
| A-19 | Reserved names/null/empty shapes | Model fields named `value`/`reset` work; explicit empty/nullable shapes hydrate consistently. |
| A-20 | Accessible controls | Keyboard, focus, error IDs, IME, empty numbers, checkbox/multiselect, unmount policies pass. |
| A-21 | Concurrent SSR | Two interleaved requests cannot observe each other's mutable state or payload. |
| A-22 | Stream lifecycle | Finish, shell error, late error and abort dispose scopes at the right time. |
| A-23 | Delayed hydration | Initial snapshot remains available despite live updates; navigation/abandonment releases obsolete generations without evicting still-needed data. |
| A-24 | Payload security | No credential/opaque handle leakage; malicious text/keys cannot execute or pollute prototypes. |
| A-25 | RSC client boundary | Live services/signals do not cross data boundary; server-only imports excluded from client output. |

### 21.3 Build and compute tests

| ID | Scenario | Phase | Pass condition |
| --- | --- | --- | --- |
| A-26 | Native compiler failure/fallback | 1 | Native subprocess behavior, separate source/environment revisions and coherent build generations pass; no WASM fallback. |
| A-27 | TS/CSS HMR | 1+ | No application native build for unchanged compute closure; in Phase 2/3 a new missing native export triggers codegen/relink. Stable token/action identity and remount policy prevent stale consumers. |
| A-28 | Native import unused | 2 | No retained compute export. |
| A-29 | Native call only in dead TS function/re-export chain | 2 | Dead caller removed, native export absent, no WASM if all exports disappear. |
| A-30 | Dead service/lazy computed | 2 | Remove when pure/non-escaping proof exists; otherwise retain with reason. |
| A-31 | Live service unused member | 2 | Proven closed-world example pruned; getters/enumeration/escape counterexamples retained. |
| A-32 | Event/effect/dynamic access | 2 | All potentially executed functions retained despite no immediate call. |
| A-33 | Library build | 2 | Public API exports retained for external callers. |
| A-34 | Native transitive helper | 2 | Behavior retained even without direct TS import; no requirement to preserve helper symbol name. |
| A-35 | Single consolidated output | 2 | Multiple Rust source files yield one compatible app artifact, not per-function/domain assets. |
| A-36 | Two-pass consistency | 2 | Changed generation/options or missing export fails; a shrinking final live set reconverges/relinks or fails without claiming exact elimination. |
| A-37 | ABI precision and types | 2 | Bigints/ranges/null/errors round-trip; invalid JS inputs fail predictably. |
| A-38 | Module/worker ownership | 2 | First initialization deduplicates; bounded instances; transferred/borrowed buffers obey contract. |
| A-39 | Native HMR race/failure | 2 | Latest complete generation only; previous good code retained on failure; no stale result or mutation replay. |
| A-40 | Disabled compute | 2/3 | No extra compute bytes, tool requirements, worker or network work. |
| A-41 | Go adapter | 3 | Repeat applicable A-28–A-40 for Go plus runtime/bootstrap/precision/init-side-effect fixtures. |
| A-42 | Clean deployment | Relevant phase | Fresh machine/container runs advertised target; all assets/runtime dependencies accounted for. |
| A-43 | Performance reproduction | Every phase | Frozen workload/checksums and metadata reproduce report; no unsupported speed claims. |

### 21.4 Formatting, linting and documentation tests

These fixtures prove the quality gates detect real defects; they are not a quota of tests for every comment. Bootstrap representative checks in iteration 1.0 and expand coverage as APIs/packages appear. Retain intentional failing fixtures in isolated test profiles so ordinary repository checks stay meaningful.

| ID | Scenario | Phase | Pass condition |
| --- | --- | --- | --- |
| A-44 | Formatting and nonmutating CI | 1+ | TS/TSX/JSON and Rust drift is detected; the explicit local format command is idempotent; CI leaves tracked source/config unchanged. Add Go and other supported formats when introduced. |
| A-45 | Independent lint/type gates | 1+ | A representative Biome violation and a type error missed by transpilation each fail the appropriate command; required warnings fail; a child-process failure reaches the aggregate exit code. |
| A-46 | Interface policy and consumer compatibility | 1+ | Named object contracts follow the interface convention; aliases remain valid for unions/derived types; equivalent supported interface/alias form models type-check; reviewed exceptions do not weaken unrelated files. |
| A-47 | Public documentation coverage | 1+ | Removing an interface/member/callable-signature comment or a required parameter/type-parameter description fails the coverage gate. Omitting a public package or hiding a public declaration does not produce a false pass; valid inherited docs resolve. |
| A-48 | Docs syntax, links and examples | 1+ | Malformed required TSDoc, broken Fumadocs routes/anchors/API links and stale public examples fail their respective checks. Contextual/negative examples use maintained fixtures; required runtime examples demonstrate their stated behavior. |
| A-49 | Native documentation gates | 1 Rust; 3 Go | Missing required Rust docs, broken rustdoc links and a failing doctest are detected. Phase 3 also detects missing exported Go docs and unformatted Go; earlier-phase checks do not invoke Go. |
| A-50 | Documentation generation and change coherence | 1+; bridge in 2/3 | Source/declaration/API-model/Fumadocs inventories agree; changed comments regenerate affected reference output; shipped declaration comments survive. Later native docs and ABI metadata propagate deterministically to TS; stale/manual generated edits are detected. |
| A-51 | Scoped exclusions and tooling isolation | Every phase | Intentional DCE/parser fixtures retain semantics under narrow check profiles; generated public contracts remain covered. Docs-only UI/build/compiler tools add no ordinary-consumer runtime bytes or tool requirements; Phase 1 docs and consumer apps emit/initialize no WASM and require no Go. |
| A-52 | Fumadocs site build and discoverability | 1+ | Docs build/local preview works in the selected host mode; direct routes, headings, accessible navigation/search, generated API pages and comment/content refresh work. Static mode serves real prebuilt pages/index/assets; extraction/filesystem code is absent from browser output. |
| A-53 | Full API coverage beyond type tables | 1+ | A fixture with object interfaces, standalone functions, overloads, callable signals, generic/recursive types, inherited members and re-exports produces complete records/pages. Standard remarks and links survive; hidden/omitted public members fail coverage; malformed MDX interpolation is prevented. TypeDoc is not required by the configured pipeline. |

### 21.5 First-party routing tests

All cases below are Phase 1 release requirements unless the row explicitly identifies later native proof. Test source APIs against real generated application types, a real browser/history implementation and the chosen server host. Static Markdown examples do not satisfy these gates. The router suite must exercise the supported explicit and file-generated route models without treating unimplemented combinations as passing.

| ID | Scenario | Pass condition |
| --- | --- | --- |
| A-54 | Route structure and identity | Explicit IDs are unique within a router; dots do not create ancestry; no public `kind` is required; componentless groups work; incompatible eager/lazy/redirect combinations and duplicate mounted identities produce useful diagnostics. |
| A-55 | Root and lazy child composition | Nested lazy feature definitions compose the complete parent path/parameter set; unsupported dynamic discovery and shadowed parameter names are diagnosed; import failures are not wildcard matches. |
| A-56 | Correlated typed navigation | Positive and negative TS fixtures prove route ID/params/query correlation, required inherited params, defaulted versus required query fields, invalid literals, no-param routes and wildcard target restrictions. No permissive string/any overload hides mistakes. |
| A-57 | Typegen and editor behavior | Fresh checkout/bootstrap, add/remove/rename and lazy/query edits update per-app declarations and language-service completions/diagnostics. Missing/failed/stale output fails visibly; no global registry leakage, circular inference or manually duplicated authoritative map. |
| A-58 | URL parameter and query codecs | Composed path params, navigation input, raw URL values and parsed output match their contracts. Defaults, safe integer bounds, repeated scalar rejection, declared arrays, unknown-key policy, independent branch schemas, raw read-only access and serialization round trips are tested. |
| A-59 | Matching and fallback distinctions | First complete eligible branch wins; empty defaults and static/dynamic order work; feature/root/outlet wildcards have defined scope. Unknown IDs, invalid query, guard denial, missing resources and failed imports are not silently converted into unmatched URLs; intended SSR statuses are explicit. |
| A-60 | Guard sequence and injector ownership | Sequential Joinbud lists short-circuit as specified; leave checks run deepest-first on current scopes; ancestor child checks use declaring-owner injection and distinct child snapshots. Match-time incomplete params and guard-before-resolver restrictions are enforced; no ambient injector survives await. Incompatible full-stack recognition execution modes diagnose; shared callbacks are not assumed to return identical cross-host results. |
| A-61 | Leave confirmation lifecycle | Pristine forms allow; dirty forms use the runtime confirmation token; Leave/Stay/dismiss/abort settle correctly. Already-aborted and superseded requests close only their own dialog, remove listeners and settle once. A later guard/resolver/import failure preserves the current draft. |
| A-62 | Resolver/resource authority | Required parent data is available before dependent child resolution; independent work follows the declared concurrency policy. Deferred/background resources do not masquerade as required data. Cache identity, errors, timeout, cancellation and refresh policies preserve editable state. |
| A-63 | Candidate, retained and committed isolation | A denied or cancelled navigation cannot change displayed params/query/data/form state in retained owners. Stale guard/resolver/import results cannot activate or publish. Provisional scopes release; current and independently owned work survives. |
| A-64 | React outlet ownership | Strict Mode, abandoned render, Suspense, errors and delayed commits do not activate speculative effects, leak outlets or prematurely dispose route services. Snapshot getters are cached and coherent; transition behavior uses supported React semantics. |
| A-65 | Business scope identity and reuse | Parent/child reuse follows declared route/owner/business keys. Changing workspace/invoice identity selects a new scope, while sibling child navigation preserves the intended draft. Query revalidation and server refresh do not silently reset dirty forms. |
| A-66 | Named and namespaced outlets | Same local outlet name works under distinct owners; duplicate same-owner names and missing required placements diagnose. Open/replace/close and multi-outlet changes obey one accepted snapshot; rejected required branches leave committed siblings coherent. |
| A-67 | Canonical outlet URLs and direct loads | The 1.R0 grammar passes parse/serialize and canonicalization properties for nested primary/named branches, pathless-owner disambiguation, escaping, Unicode, limits and invalid input. Copy/open/refresh/server render reconstruct the same addressable tree without hidden history-only state. |
| A-68 | Browser history and link semantics | Push/replace and permitted POP work; denied back/forward restores the correct entry without loops, and newer intent supersedes stale restoration. Direct links, modified/external clicks, fragment changes, title/focus/scroll and browser-unload separation follow the documented policy. |
| A-69 | Lazy loading and safe prefetch | Root metadata does not eagerly import all pages/providers; loadChildren and loadComponent remain distinct. Preliminary guards only promise pre-import protection when available. Prefetch creates no active route effects, dialogs or mutations; failed and uncancellable imports settle without stale activation. |
| A-70 | Router SSR request/stream lifecycle | Initial routes and named outlets render with isolated request scopes. Critical authorization/redirect/status precedes header flush. Success, preflush/late error, body abort and outstanding owned cleanup dispose at the correct time; a returned Response is not completion. |
| A-71 | Server navigation/data handler | Direct requests cannot bypass authorization by claiming client guards passed. Targets, parameters, handler eligibility, origins/redirects, cache identity and payload limits are validated. Client-only/server-only code separation and fresh per-request DI hold; transport errors differ from cancelled navigation. A different server-recognized route/outlet plan yields route-match-conflict before critical resolution, irrespective of claimed browser approvals. |
| A-72 | Route hydration and build generations | Approved route/outlet IDs and immutable snapshots match server HTML and compatible manifests/codecs/handler tables. Delayed boundaries retain their generation. Stale deployment payloads fail/recover explicitly without secrets, dirty-edit loss or reload loops. Client-only critical data/entry decisions require a matching fallback or configuration error, and post-hydration revalidation cannot replace the initial snapshot. The RSC claim remains separately tested. |
| A-73 | Route HMR consistency | Route add/remove/ID/path/query/provider/handler edits produce coherent type/client/server generations. Failed generation keeps the last valid dev state visibly; CI fails. Pending stale work cannot publish, and incompatible active-route migration protects dirty state without replaying mutations. |
| A-74 | Router-disabled isolation | A signals/DI/forms consumer importing no router emits no router chunks/manifests, history listeners, server handlers or React Router dependency. A router-enabled app receives only the required client/server entry points; existing core budgets keep their defined scope. |
| A-75 | Accessible routing and diagnostics | Keyboard links, current-page indication, focus/title/scroll, modal/inspector operation and route errors remain usable. Diagnostic codes identify relevant route/owner/attempt/source without exposing sensitive query, form, session or resolver values. |
| A-76 | Optional file authoring parity | The bounded file-convention module generates the same IDs/paths/providers/guards/outlets as equivalent explicit routes. Conflicts, unsupported dynamic placement and duplicate mounts fail; there is one runtime router and one history owner. |
| A-77 | Bounded cancellation and shared work | Rapid navigation, never-settling guards/resolvers, dialog races, shared fetch consumers and repeated enter/leave stay within configured bounds. Cancelling one owner does not abort another valid lease; stale imports cannot reactivate abandoned work. No mutation is treated as rollback-safe. |
| A-78 | Navigation outcomes and recovery | Committed, denied, redirected, cancelled, invalid-input, not-found and operational-error outcomes are observable and deterministic. Redirect cycles, lazy/data failures and same-URL/rerun policies preserve current state or use the explicit error boundary; recovery is not an accidental wildcard. A route-match-conflict preserves the current screen, triggers no automatic same-URL retry, and follows the bounded explicit recovery policy with all required checks. |
| A-79 | Routing performance evidence | B-ROUTE/B-NAV/B-OUTLET/B-ROUTE-SSR/B-TYPEGEN reports include equivalent behavior, raw data, byte/latency/memory stage costs and router-disabled controls. Claims match tested modes; no feature is omitted from only one comparison candidate. |
| A-80 | Routes as reachability roots | Phase 1 TS builds retain configured direct-linkable/lazy routes even without internal links or visits; metadata does not force eager implementation imports. Phase 2 native fixtures retain compute used solely by those live routes while eliminating proven dead TS callers. |

### 21.6 Language-server and editor tests

These cases prove the Phase 1 core editor contract on actual supported hosts. Optional semantic-color/live-overlay modes need extra evidence before being advertised; A-96 extends to compute only in the corresponding later phase.

| ID | Area | Required evidence |
| --- | --- | --- |
| A-81 | Protocol and process lifecycle | Actual stdio initialize/capabilities, document sync, cancellation, shutdown/exit, malformed-message handling, clean stdout, bounded crash recovery and missing/incompatible binary status. |
| A-82 | Unsaved text and Unicode | Ordered incremental/full edits, incomplete syntax, undo, CRLF/non-BMP characters, negotiated/default UTF-16 ranges, close/reopen and edits in several documents produce correct locations and bounded state. |
| A-83 | Snapshot/cancellation races | Late diagnostics/completions/actions cannot supersede newer document/project state. Cancelled requests settle, obsolete diagnostics clear, superseded work coalesces and closing roots releases owners. |
| A-84 | Binding and project identity | Aliases/re-exports/shadowing and unrelated lookalike helpers behave correctly. Several apps with equal IDs, separate schemas/configurations, deleted/renamed files and lazy roots have independent results. |
| A-85 | Framework diagnostic parity | Identical saved snapshots produce consistent CLI/editor framework rule codes and meanings. Dynamic/conditional behavior is not asserted as a static error; ordinary TS/Biome diagnostics are not duplicated. |
| A-86 | Completion and hover | Supported contextual IDs/outlets and documented contracts complete/explain correctly while normal TS symbols, imports and signatures continue to work. Unsupported/pending information is labelled, not invented. |
| A-87 | Generated-contract coherence | Unsaved route/query changes, save/typegen, failed generation and recovery respect the declared pending/visible boundary. Suggested typed targets agree with the host TS program; any virtual-overlay claim is tested against that actual service. No unsaved-source flushing or hidden keystroke writes. |
| A-88 | Source navigation and references | Recognized literals/contract references jump to correct authored lazy sources, with valid generation maps and explicit static scope. No module execution, eager browser loading or false claim of complete dynamic references. |
| A-89 | Safe actions and route-ID refactor | Explicit versioned/previewed edits change only validated declarations/references, reject stale/ambiguous scope, preserve generated-file ownership and leave ordinary TS symbol rename intact. |
| A-90 | Provider and highlighting ownership | Both hosts preserve ordinary TSX syntax/types and Biome formatting. Completion/hover/action arbitration and duplicate handling pass; sparse Joinbud semantic tokens do not replace normal colors. Optional enhancements are tested or disabled explicitly. |
| A-91 | Real VS Code and Zed workflows | Install/activate local adapters, open a Joinbud/non-Joinbud/multi-root project, edit and inspect diagnostics, complete/navigate/refactor, restart and close on the pinned supported host matrix. A protocol mock alone cannot pass. |
| A-92 | Zed adapter boundary | The exact host-required WASM registration/launch shim is separately built/audited. It imports no Joinbud analyzer/compiler/runtime/compute code; default native/app builds need no WASM target and no shim reaches consumer/server/browser/compiler assets. |
| A-93 | Trust and native distribution | Trusted executable selection/versioning and platform errors are inspectable. Untrusted settings/source/comments cannot execute app config/hooks, shell commands or hover commands, apply edits or trigger unapproved downloads/toolchain changes. |
| A-94 | Editor performance and cleanup | B-LSP/B-EDITOR report startup, indexing, interactive latency, CPU, native/semantic-worker memory and cancellation under equivalent workloads. Repeated workspace changes/shutdown stay bounded; feature-disabled comparison preserves normal TS/Biome work. |
| A-95 | Independent adoption and documentation | Runtime packages and deployment output contain no editor/LSP dependencies; plain generated TS APIs work without the adapter. Fumadocs setup/troubleshooting/capability/generation docs match actual supported integrations and phase restrictions. |
| A-96 | Later native metadata extensions | Phase 1 requires no native application-compute tools. Phase 2 Rust and Phase 3 Go tests add ABI/build-state diagnostics and versioned generated-to-native source navigation while preserving native language-server ownership; unsupported cross-language rename is not implied. |

## 22. Reliability, security and compatibility

### 22.1 Supported platform policy

Initial development targets are macOS ARM64 and Linux x64, with Windows x64 added only when native tooling and process lifecycle pass CI. This is a proposed implementation order, not a claim of present support. Publish exact browser, React, Vite, TypeScript, Node, Bun and Rust versions/ranges at each checkpoint. Other architectures require separate native artifacts/tests; cross-compilation alone is insufficient evidence.

Runtime packages must remain usable with ordinary ESM tooling and package managers. Joinbud's repository uses Bun; consumers are not forced to migrate their monorepos. React Native and unrestricted edge platforms are future adapter work, not silently included in the initial browser/SSR matrix.

### 22.2 Operational requirements

- Bound compiler and compute queues, timeouts and memory. Detect crashed workers/processes and reject affected jobs once.

- Bound navigation attempts, route depth, URL/query/payload sizes, redirects, pending dialogs, resolver waits and retained generations. Distinguish user cancellation from operational errors and expose stable diagnostics.
- Validate server navigation targets and handler eligibility independently of browser-supplied route IDs or guard results. Keep server-only code and sensitive values out of client manifests; allow only validated redirect destinations under the documented same-origin/external policy.
- Never publish partial output generations; include content/ABI hashes and verify the final manifest.
- Redact state/error payloads in logs and DevTools. Provide explicit source-level debugging without exposing production secrets.
- Resolve executable paths safely and pass structured argv; no interpolating application paths into a shell command.
- Native build scripts/dependencies are executable code. Use normal repository trust policy and CI isolation; Joinbud is not a sandbox for arbitrary hostile packages.
- Treat browser compute results as untrusted input on the server. Client WASM is distributed code, not a mechanism for keeping proprietary algorithms secret.
- Protect document/record keys and decoded payloads against prototype pollution; enforce input limits before expensive decoding.
- Maintain package licenses/dependency notices, reproducible release metadata and a vulnerability update process. Public publication requires verified namespace ownership.

### 22.3 Compatibility test layers

CI includes section 5.7 quality/documentation gates, Rust tests, TS type tests, runtime behavior tests, browser tests, SSR streams, package-consumer fixtures and native executable/process tests. `bun test` alone does not establish browser behavior, formatting, lint or documentation completeness. Platform support is based on observed fixture results, not declared target triples.

Source maps and generated declarations are part of correctness. Exceptions must point to the relevant TS/Rust/Go input where supported; unmapped generated internals need clear module/export identifiers.

## 23. Risks and decision records

### 23.1 Risk register

| ID | Risk | Mitigation / decision gate |
| --- | --- | --- |
| R-01 | Automatic tracking conflicts with concurrent React semantics | Explicit hook baseline; bounded transforms; prop/abandonment fixtures before release. |
| R-02 | Service activation leaks from render/replay | Separate construction/activation/disposal, committed ownership ADR and lifecycle tests. |
| R-03 | Late hydration sees changed live state | Immutable snapshot registry and boundary-safe payload timing. |
| R-04 | Deep form validation is expensive | Measure validation independently; local rules where available; no arbitrary schema decomposition claim. |
| R-05 | Generic inference becomes slow/unsound | Type fixtures, compiler-time budgets, bounded recursive types and explicit structure escape hatch. |
| R-06 | Bundler metadata is insufficient for compute liveness | Real prototype/fixtures; stable semantic identities; conservative retention or documented unsupported integration. |
| R-07 | Unsafe member/provider pruning breaks behavior | Closed-world subset only; retain on escape/dynamic access; differential tests and reasons. |
| R-08 | Consolidated WASM increases first-use latency | Lazy initialize; measure total bytes/startup; explicit optional split proposal only if justified. |
| R-09 | Multi-language bindings duplicate/lose data | One versioned IR, runtime validation, exact integer codecs and ownership tests. |
| R-10 | Native HMR leaks generations or replays side effects | Bounded staging/draining, operation tags, explicit migration and mutation non-replay. |
| R-11 | Bun/native dependency mismatch | Native subprocess baseline; own CI; advertise only observed support. |
| R-12 | Project scope obscures whether performance improved | Three phases, small iterations, immutable reports and feature-disabled controls. |
| R-13 | Name/namespace availability | Joinbud remains working branding; verify before public registry/domain commitment. |
| R-14 | Literal Yew was intended | Visible assumption; do not add alternate renderer or WASM until owner changes the explicit phase decision. |
| R-15 | Documentation gates miss public members or accept misleading comments | Export/member inventory, per-package TS resolution, Fumadocs API-model coverage, TSDoc parsing and peer review; conformance/negative fixtures prove enforcement. |
| R-16 | Documentation helper is mistaken for a complete API extractor, or brings WASM/browser compiler code | Build-time type tables, bounded semantic exporter, standard-tag normalization, explicit JS highlighting/search and browser-output checks; A-52–A-53. |
| R-17 | Router scope expansion is hidden inside a small integration task | Required 1.R0–1.R6 track, separate routing baselines/size budget and integrated 1.9 release gate. |
| R-18 | Pending navigation mutates retained state or disposes current drafts | Explicit candidate/committed versions, guard ownership, commit leases, non-destructive leave checks and cancellation fixtures. |
| R-19 | Named-outlet URLs cannot reconstruct pathless/nested owner state | One versioned URL-tree grammar and ownership ADR before core work; round-trip/direct-load/history/SSR suite. |
| R-20 | Typegen weakens types, becomes cyclic, or eagerly imports feature code | Rooted static discovery, independent query contracts, correlated targets, per-app maps, language-service fixtures and emitted-bundle checks. |
| R-21 | Custom SSR lacks a secure/coherent server data protocol | Dedicated allowlisted handler table, per-request authorization/scopes, preflush outcomes, compatible manifests and explicit transport/version tests. |
| R-22 | A basic RSC host fixture is advertised as full router/RSC support | Separate compatibility claims and one history owner; retain the RSC-02 host gate. |
| R-23 | Denied POP or route HMR restores stale state over new intent | History entry/generation tracking, supersession policy, dirty-state protection and complete-generation publication tests. |
| R-24 | Compiler and LSP diagnostics drift or infer unsupported TS semantics | Shared framework analysis, saved-snapshot parity and explicit TS ownership; LSP-02/03/09. |
| R-25 | Unsaved route suggestions disagree with host TypeScript contracts | Four-generation model, visible pending state and proven host overlays only; LSP-08/A-87. |
| R-26 | Editor providers suppress TS completion, rename, tokens or Biome | Per-host capability ownership, explicit framework refactors and real coexistence fixtures; LSP-12–LSP-15. |
| R-27 | Zed host shim leaks WASM into native tooling or application builds | Exact PH-04 audit, separate Cargo target/workspace and package-boundary tests; A-92. |
| R-28 | Project inspection executes untrusted code or unsafe workspace edits | Static analysis, host trust, structured argv, safe markup and versioned explicit edits; LSP-12/18. |
| R-29 | LSP/semantic helpers cause excessive editor memory or latency | Bounded incremental caches/processes, cancellation and equivalent editor measurements; LSP-17/A-94. |

### 23.2 ADRs required before dependent code

1. Exact version/host compatibility matrix and default RSC host fixture.
2. Reactive scheduler, exception behavior, equality and disposal ordering.
3. React tentative/committed scope ownership and current-prop computed semantics.
4. Form authoritative model, shape descriptors, aggregate statuses and reset identities.
5. Snapshot codec, streaming boundary keys, request-context adapter and data redaction.
6. Native compiler protocol, process lifecycle, cache hashes and plugin ordering.
7. Supported liveness extraction contract and safe service/member pruning subset.
8. Compute ABI/schema, async/sync APIs, transfer and cancellation ownership.
9. Consolidated native link target and dependency incompatibility diagnostics.
10. HMR generation publication and declared-state migration strategy.
11. Go target/runtime selection and matching support code.
12. Formatting/lint ownership, pinned Biome and TSDoc profiles, Fumadocs host/UI/content mode, bounded API export/coverage, JS-only highlighting/search, example classification and scoped exceptions; resolve in iteration 1.0.

13. Routing URL-tree grammar, canonical encoding, pathless and nested named-outlet owner addressing, first-complete matching, wildcard/not-found status and parse/serialize limits; mandatory in 1.R0 before 1.R1.
14. Route instance/reuse keys, current/candidate/retained ownership, sequential guard policy, resolver dependencies, cancellation/dialog settlement and POP restoration; 1.R0 before dependent runtime work.
15. Per-application route discovery/typegen, query parsing/serialization/default/unknown-key policy, independent contract modules, dynamic boundary, file conventions and editor/CI freshness; 1.R0, verified in 1.R5.
16. Router server data protocol, execution lanes and shared recognition restriction, route-match-conflict/recovery, client-only SSR fallback, route/handler allowlist, transport/version/status/redirect/security/cache policy, hydration skew handling and RSC claim boundaries; contract in 1.R0, proof in 1.R4.
17. Router runtime/typegen benchmark equivalence, route-disabled isolation, measured optional-router budget and route HMR migration behavior; baseline in 1.R0, budget before 1.R6 release review.

18. Language-server protocol subset, shared Rust analysis/TS semantic boundary, document encodings/snapshots, application identity and diagnostic parity; decide in 1.L0 and prove in 1.L1.
19. VS Code/Zed feature arbitration, generated-contract visibility, optional live overlays/tokens, explicit refactors, native binary/trust policy and PH-04 isolated adapter build; prototype in 1.L0 and prove in 1.L2–1.L3.
20. Editor corpus, latency/memory/CPU budgets, cache/restart bounds, actual host compatibility and later native-origin mapping; baseline in 1.L0 and release evidence in 1.L4.

ADRs must state alternatives and tests, not simply repeat a preference. A failed proof of concept requires revising the approach while retaining the user's architectural constraints; it must not be hidden behind a successful build of a simplified case.

## 24. Coding-agent execution contract

### 24.1 Start here

The owner will supply a repository/path and any existing project rules. Then:

1. Read repository instructions, status, package manifests and current work; preserve unrelated changes.
2. Add this PRD and the review record under `docs/`, adapting filenames only as necessary.
3. Create a bounded execution plan for **iteration 1.0 only**, plus a visible backlog mapping every later requirement to its phase.
4. Resolve tool versions from official sources and repository constraints; create compatibility and architecture decision records.
5. Create Bun/Cargo workspaces and a minimal native Rust compiler/CLI protocol with a TS/Vite consumer fixture; establish section 5.7 quality commands and the initial documented public surface.
6. Establish B0/B1 benchmark scenarios and phase validation before optimizing; register the 1.R0 route-equivalence corpus and router-disabled control before routing claims.
7. Open small reviewable changes with test evidence. Continue through Phase 1 iterations as authorized; do not mix in Phase 2 code to make an example appear complete.

### 24.2 Work item template

```md
## Work item: <phase.iteration / requirement IDs>
Problem and expected user behavior:
Dependencies and existing contracts:
Files/packages allowed to change:
Implementation boundaries and non-goals:
Acceptance cases and proof artifacts:
Source/API documentation and example changes:
Formatting/lint/type/docs gate results and scoped exceptions:
Benchmark scenario affected:
Failure/rollback and migration behavior:
Review findings and resolution:
Remaining limitations:
```

### 24.3 Rules for implementation agents

- Implement the TypeScript runtime as TypeScript, not Rust/WASM. Implement Joinbud's compiler/CLI logic in Rust with thin host adapters.

- Implement first-party routing in Phase 1 under section 8A and 1.R0–1.R6. Do not replace it with React Router or a Next.js host, remove its required server/typegen work, or introduce a competing fallback history owner. The docs host remains an independently tested tool application.
- Honor the phase boundary: no application compute SDK, app/docs/runtime/compiler/native-LSP `.wasm` output or Go requirement in Phase 1. PH-04 permits only the separately audited Zed registration/launch artifact. Planning an IR is permitted; publishing a dormant runtime dependency is not.
- Keep APIs honest: unsupported syntax/configuration must fail explicitly; do not ship no-op compiler flags, stub validations, fake benchmark reports or placeholder “production-ready” modules.
- Use actual public React APIs and respect render purity, hooks and lifecycle. Do not use timers or global flags as a substitute for a proven concurrent lifecycle design.
- Never satisfy DCE by deleting observed effects, lying about `sideEffects`, ignoring dynamic consumers or silently changing DI semantics.
- Preserve exact input/output semantics when comparing TS/Rust/Go. Do not introduce different algorithms or weaker validations in the faster variant without reporting that difference.
- Build artifacts must correspond to source/toolchain/manifests under review. Run a real consumer app, not only internal package tests.
- Follow the interface convention, Biome formatting/lint rules and native tool policies. Document public declarations/members and relevant internal invariants as code is written; do not defer comments or API docs to a cleanup phase.
- Run section 5.7 quality gates and update maintained examples with API changes. Do not hand-edit generated bridge docs, hide public symbols from coverage, or apply unsafe lint fixes without reviewing their semantic effect.
- Add meaningful tests at correctness boundaries. Stop expanding optional test suites once their concrete risks are covered; continue implementation.
- Every completed iteration updates docs, requirement status, review findings and benchmark evidence. A feature without its acceptance evidence remains incomplete.
- Repository commits/branches may follow established owner authorization; do not publish, deploy or overwrite unrelated work on the strength of this PRD alone.

Language-server work follows 1.L0–1.L4 and LSP-01–LSP-20. Preserve the host TypeScript and Biome ownership, unsaved/generated contract boundary and PH-04 isolation. Report actual host/version/capability results, not only protocol mocks. A build-only compiler milestone or generated route map cannot be reported as a completed editor integration.

### 24.4 Definition of done for a work item

Behavior matches its requirement; supported error/cleanup paths are tested; formatting/lint/type/native/documentation checks pass; public declarations and members have useful current comments; maintained examples compile against actual exports and relevant examples run; owner/scope boundaries and nontrivial invariants are documented; generated docs/declarations are synchronized; affected benchmarks are run or explicitly not applicable; new dependency costs are disclosed; independent review has no unresolved blocking issue. Review code, documentation and measurements, not only a checklist.

## 25. Requirement traceability

| User requirement | Normative sections / IDs | Primary delivery iteration |
| --- | --- | --- |
| Functional, closure services without classes | 6, DI-01–DI-12 | 1.2 |
| Angular-inspired hierarchical DI | 4, 6 | 1.2–1.3 |
| Signal/computed/linked/merge/untracked/effect behavior | 7, SIG-01–SIG-12 | 1.1 |
| Only affected deep consumers update from state | 4, 8, REACT-01–REACT-10 | 1.3 / 1.7 |
| Schema validation including Zod | 11, VAL-01–VAL-06 | 1.4 |
| Arbitrarily practical nested groups/arrays/atomic arrays | 10, FORM-01–FORM-04 | 1.4 |
| Append/remove/reorder with preserved metadata | 10.4, A-14–A-16 | 1.4 |
| SSR, hydration, streaming and server components | 12, SSR-01–SSR-09, RSC-01–RSC-04 | 1.3 / 1.6 |
| Runtime and build overhead comparison | 19, PERF-01–PERF-05, A-43 | 1.0 onward |
| Bun/Cargo workspaces, route and editor tasks | 5, WS-01–WS-08 | 1.0 / 1.R0–1.R1 / 1.R5 / 1.L0–1.L4 |
| Interface-first object contracts with supported aliases | 5.4, QUAL-02; 10.2; A-46 | 1.0 onward |
| Biome formatting and enforceable linting | 5.4, 5.7, QUAL-01–QUAL-08; A-44–A-46, A-51 | 1.0 onward |
| Clear interface/member comments and generated API docs | 5.5–5.6, DOC-01–DOC-07; A-47–A-50, A-53 | 1.0 onward; bridge docs in 2.1 / 3.0 |
| Fumadocs documentation platform | 5.5, DOC-03/DOC-07; A-52–A-53 | 1.0 foundation; expanded each iteration |
| First-party Angular-inspired functional routing in Phase 1 | 8A, ROUTE-01–ROUTE-25; 21.5 | 1.R0–1.R6 |
| Explicit root/lazy route trees and no redundant `kind` | 8A; ROUTE-03–ROUTE-05; A-54–A-55, A-69 | 1.R1 / 1.R3 / 1.R5 |
| IDs separate from paths, typed navigation and IntelliSense | 8A; ROUTE-04/ROUTE-07–ROUTE-12; A-56–A-58 | 1.R1 / 1.R5 |
| Guards/resolvers receive path/query and stage-correct DI | 8A; ROUTE-15–ROUTE-16/ROUTE-20–ROUTE-21; A-60–A-63 | 1.R2 |
| Explicit leave confirmation and platform `abortSignal` | 8A; ROUTE-15/ROUTE-17–ROUTE-19; A-61/A-63/A-65 | 1.R2–1.R3 |
| Primary/named/namespaced outlets and canonical deep links | 8A; ROUTE-12–ROUTE-14; A-66–A-68 | 1.R0 / 1.R1 / 1.R3 |
| Wildcards and distinct matching/validation/access/resource errors | 8A; ROUTE-06; A-59/A-78 | 1.R1–1.R4 |
| Router server requests, SSR and route hydration | 8A; ROUTE-22–ROUTE-23; 12.5; A-70–A-72 | 1.R4 |
| Optional file authoring and route generation/HMR | 8A; ROUTE-10–ROUTE-11/ROUTE-24; 13.6/15.4; A-57/A-73/A-76 | 1.R5 |
| Router footprint and fair performance evidence | 19; ROUTE-02/ROUTE-25; A-74/A-79 | 1.R0 / 1.R6 |
| Native language server and VS Code/Zed support in Phase 1 | 18.3; LSP-01–LSP-20; A-81–A-96 | 1.L0–1.L4 |
| Compiler/LSP shared analysis and accurate TS/Biome ownership | 13.1/18.3; LSP-02–LSP-03/LSP-09/LSP-14; A-85/A-90 | 1.L1–1.L3 |
| Unsaved buffers, route IntelliSense and generation coherence | 8A.6/13.6/18.3; LSP-05–LSP-08; A-82–A-87 | 1.L0–1.L2 / 1.R5 |
| Source navigation, safe refactors and host highlighting | LSP-10–LSP-15; A-86/A-88–A-91 | 1.L2–1.L3 |
| Isolated Zed shim, native binaries and editor measurements | PH-04; LSP-15–LSP-19; A-92–A-95 | 1.L0 / 1.L3–1.L4 |
| Lazy route roots preserved in later native tree shaking | 14.8; A-80 | 1.R5; native proof 2.0–2.2 |
| Rust build-time compiler and native tools | 13, COMP-01–COMP-03; 18 | 1.0 / 1.7–1.8 |
| Phase 1 app/native-tool no-WASM boundary and isolated Zed host shim | 3, PH-01–PH-04; A-01/A-92 | Every Phase 1 iteration; 1.L3 |
| Rust computation and TypeScript bridge later | 16, COMPUTE-01–COMPUTE-04 | 2.0–2.5 |
| Type-safe Rust/Go mapping | 16.2–16.4; 17 | 2.1 / 3.0 |
| No per-function/domain WASM default | 14.7, 16.5, A-35 | 2.2 |
| Dead TypeScript callers excluded from WASM | 14, DCE-01–DCE-05, A-28–A-36 | 2.0–2.2 |
| Native editing and hot reload | 15, HMR-01–HMR-08 | 1.8 / 2.6 / 3.3 |
| Go third, no earlier Go requirement | 17, GO-01–GO-09 | 3.0–3.4 |
| Separate phase branches for comparisons | 20.1, immutable tags | 1.0 / each release |
| Illustrations inside the PRD | Figures 1–14 and routing figures R1–R3; readable contracts accompany each | This document |
| Independent technical peer review | Companion review record; 20.5, 24.4 | Specification now; implementation each phase |
| Coding-agent handoff | 24 and companion handoff | Start at 1.0 after repository is supplied |

## 26. Primary references

Checked on 12 December 2026. These sources establish upstream behavior and constraints. Joinbud's APIs, budgets, phase plan and acceptance criteria are design requirements, not claims that these sources implement Joinbud. Re-check exact versions at implementation kickoff. The citations in the body use the stable identifiers below so the Markdown remains usable outside chat.

| ID | Primary source | Why it matters |
| --- | --- | --- |
| S01 | [React: Components and Hooks must be pure](https://react.dev/reference/rules/components-and-hooks-must-be-pure) | Render purity and speculative rendering. |
| S02 | [React: StrictMode](https://react.dev/reference/react/StrictMode) | Repeated development renders and effect setup/cleanup. |
| S03 | [React: useSyncExternalStore](https://react.dev/reference/react/useSyncExternalStore) | Cached snapshots, hydration data and transition constraints. |
| S04 | [React: memo](https://react.dev/reference/react/memo) | Parent-driven render optimization and its limits. |
| S05 | [React: hydrateRoot](https://react.dev/reference/react-dom/client/hydrateRoot) | Initial HTML/data consistency and hydration diagnostics. |
| S06 | [React: renderToPipeableStream](https://react.dev/reference/react-dom/server/renderToPipeableStream) | Streaming shell, completion, errors and abort. |
| S07 | [React: Server Components](https://react.dev/reference/rsc/server-components) | Server execution and framework integration boundaries. |
| S08 | [React: use client](https://react.dev/reference/rsc/use-client) | Client boundary and supported serialized values. |
| S09 | [Angular: Signals](https://angular.dev/guide/signals) | Signal/derived-state design reference. |
| S10 | [Angular: linkedSignal](https://angular.dev/guide/signals/linked-signal) | Writable dependent state design reference. |
| S11 | [Standard Schema specification](https://standardschema.dev/schema) | Validation results, issue paths and distinct input/output types. |
| S12 | [Zod: Basic usage](https://zod.dev/basics) | Parsing, async validation and transformations. |
| S13 | [Bun: Workspaces](https://bun.sh/docs/pm/workspaces) | JS workspace setup and packages. |
| S14 | [Cargo: Workspaces](https://doc.rust-lang.org/cargo/reference/workspaces.html) | Rust workspace membership and shared lockfile/configuration. |
| S15 | [Cargo: Profiles](https://doc.rust-lang.org/cargo/reference/profiles.html) | Development/release compilation tradeoffs and incremental settings. |
| S16 | [Oxc: Transformer](https://oxc.rs/docs/guide/usage/transformer) | Existing AST/transformation infrastructure; selected crates still require a separate TS correctness gate. |
| S17 | [Vite: Environment API for Plugins](https://vite.dev/guide/api-environment-plugins) | Per-environment transforms/HMR and API stability boundaries. |
| S18 | [Rolldown: Tree shaking](https://rolldown.rs/reference/InputOptions.treeshake) | Conservative side-effect and dead-code behavior. |
| S19 | [Rolldown: RenderedModule](https://rolldown.rs/reference/Interface.RenderedModule) | Candidate retained-export metadata to verify experimentally. |
| S20 | [NAPI-RS: Support and compatibility](https://napi.rs/docs/more/support-compatibility) | Native host/platform support limitations. |
| S21 | [wasm-bindgen: Exported Rust types](https://wasm-bindgen.github.io/wasm-bindgen/reference/types/exported-rust-types.html) | Default struct wrappers differ from a plain-record ABI. |
| S22 | [wasm-bindgen: Numbers](https://wasm-bindgen.github.io/wasm-bindgen/reference/types/numbers.html) | Native numeric representations and JS mapping. |
| S23 | [MDN: WebAssembly.Module](https://developer.mozilla.org/en-US/docs/WebAssembly/Reference/JavaScript_interface/Module) | Compiled module versus execution instances. |
| S24 | [Go: WebAssembly](https://go.dev/wiki/WebAssembly) | Browser Go runtime and host integration. |
| S25 | [TinyGo: WebAssembly](https://tinygo.org/docs/guides/webassembly/) | Alternative Go WASM target, separately evaluated. |
| S26 | [Bun: Single-file executable](https://bun.sh/docs/compiler/executables) | Standalone server/tool executable and explicit asset embedding. |
| S27 | [React: Rules of Hooks](https://react.dev/reference/rules/rules-of-hooks) | Legal generated Hook placement. |
| S28 | [Yew: Getting started](https://yew.rs/docs/getting-started/introduction) | Why literal Yew conflicts with the no-WASM React foundation. |
| S29 | [React: Rendering lists](https://react.dev/learn/rendering-lists) | Stable row identity and React keys. |
| S30 | [TypeScript: Interfaces and type aliases](https://www.typescriptlang.org/docs/handbook/2/everyday-types.html#differences-between-type-aliases-and-interfaces) | Object-contract convention, extension and declaration merging. |
| S31 | [Biome: Configuration](https://biomejs.dev/reference/configuration/) | Pinned formatter, lint and assist configuration. |
| S32 | [Biome: CLI](https://biomejs.dev/reference/cli/) | Nonmutating CI checks, warning policy and local write commands. |
| S33 | [Biome: Language support](https://biomejs.dev/introduction/language-support/) | Version-specific coverage and embedded-language limitations. |
| S34 | [Biome: useConsistentTypeDefinitions](https://biomejs.dev/linter/rules/use-consistent-type-definitions/) | Interface-style enforcement and unsafe conversion-fix classification. |
| S35 | [Biome: useImportType](https://biomejs.dev/linter/rules/use-import-type/) | Type-only imports and applicable module behavior. |
| S36 | [TSDoc](https://tsdoc.org/) | Structured source-documentation syntax, parser and tag conventions. |
| S37 | [Fumadocs: React Router installation](https://www.fumadocs.dev/docs/react-router/manual-installation) | Docs host, UI variants and integration boundaries. |
| S38 | [Fumadocs: TypeScript MDX integration](https://www.fumadocs.dev/docs/react-router/markdown/typescript) | Build-time type tables, annotation semantics and content paths. |
| S39 | [Rust: rustfmt](https://github.com/rust-lang/rustfmt) | Native Rust formatting and check mode. |
| S40 | [Rust: Clippy usage](https://doc.rust-lang.org/clippy/usage.html) | Workspace lint checks and warning/error policy. |
| S41 | [Rustdoc: Lints](https://doc.rust-lang.org/rustdoc/lints.html) | Missing documentation and broken intra-doc link checks. |
| S42 | [Rustdoc: Documentation tests](https://doc.rust-lang.org/rustdoc/write-documentation/documentation-tests.html) | Executable/compile-fail examples and doctest behavior. |
| S43 | [Go: Doc comments](https://go.dev/doc/comment) | Native package/export documentation and example conventions. |
| S44 | [Go: vet](https://pkg.go.dev/cmd/vet) | Go static checks, distinct from documentation coverage. |
| S45 | [Fumadocs: Auto Type Table](https://www.fumadocs.dev/docs/ui/components/auto-type-table) | Object-type scope, server-only component and filesystem requirements. |
| S46 | [Fumadocs MDX: Vite](https://www.fumadocs.dev/docs/mdx/vite) | Supported Vite plugin and content-source integration. |
| S47 | [Shiki: RegExp engines](https://shiki.style/guide/regex-engines) | Explicit JavaScript engine instead of Oniguruma/WASM. |
| S48 | [Fumadocs: FlexSearch](https://www.fumadocs.dev/docs/headless/search/flexsearch) | Search configuration and real static-index delivery. |
| S49 | [TypeScript: Using the Compiler API](https://github.com/microsoft/TypeScript/wiki/Using-the-Compiler-API) | Source symbols/type inspection and version-specific API constraints. |
| S50 | [Angular: Define routes](https://angular.dev/guide/routing/define-routes) | Explicit path parameters, child definitions, wildcard and declaration-order reference. |
| S51 | [Angular: Route guards](https://angular.dev/guide/routing/route-guards) | Guard categories, canMatch fallthrough, redirects and current async-array semantics; Joinbud defines its own sequence. |
| S52 | [Angular: Data resolvers](https://angular.dev/guide/routing/data-resolvers) | Required data and parent-to-child dependencies; waterfall tradeoffs. |
| S53 | [Angular: Loading strategies](https://angular.dev/guide/routing/loading-strategies) | Distinct lazy components/children and loading-boundary reference. |
| S54 | [Angular: Outlets](https://angular.dev/guide/routing/show-routes-with-outlets) | Primary, nested and named placement concepts. |
| S55 | [Angular: RouterOutlet](https://angular.dev/api/router/RouterOutlet) | Named branches represented in a URL tree. |
| S56 | [TypeScript: Template literal types](https://www.typescriptlang.org/docs/handbook/2/template-literal-types.html) | Literal identities, string-pattern inference and typed mappings. |
| S57 | [TypeScript: Mapped types](https://www.typescriptlang.org/docs/handbook/2/mapped-types.html) | Correlated per-ID navigation contract generation. |
| S58 | [WHATWG DOM: AbortSignal](https://dom.spec.whatwg.org/#interface-abortsignal) | Platform cancellation state and abort event; distinct from reactive signals. |
| S59 | [WHATWG URL Standard](https://url.spec.whatwg.org/) | URL/search parsing, serialization and encoding foundation. |
| S60 | [WHATWG HTML: Navigation and history](https://html.spec.whatwg.org/multipage/nav-history-apis.html#the-history-interface) | Browser history and navigation behavior; Joinbud still needs tested restoration policy. |
| S61 | [Next.js: Parallel routes](https://nextjs.org/docs/app/api-reference/file-conventions/parallel-routes) | File slots and reload fallbacks differ from auxiliary URL branches. |
| S62 | [TypeScript: Language Service API](https://github.com/microsoft/TypeScript/wiki/Using-the-Language-Service-API) | Program versions, diagnostics and completion tooling for generated route contracts. |
| S63 | [Microsoft: LSP specification, 3.17 baseline](https://microsoft.github.io/language-server-protocol/specifications/lsp/3.17/specification/) | Protocol lifecycle, capabilities, document sync, encodings, cancellation and versioned edits; selected compatibility baseline, not a latest-version claim. |
| S64 | [TypeScript: Standalone server](https://github.com/microsoft/TypeScript/wiki/Standalone-Server-%28tsserver%29) | TypeScript editing service and its separate protocol. |
| S65 | [TypeScript: Language-service plugins](https://github.com/microsoft/TypeScript/wiki/Writing-a-Language-Service-Plugin) | Editing augmentation does not add syntax or alter normal tsc checking/emit. |
| S66 | [VS Code: Language-server extension guide](https://code.visualstudio.com/api/language-extensions/language-server-extension-guide) | Thin client/native server process integration. |
| S67 | [VS Code: API reference](https://code.visualstudio.com/api/references/vscode-api) | Feature-specific provider selection/merging and edit APIs. |
| S68 | [VS Code: Semantic highlighting](https://code.visualstudio.com/api/language-extensions/semantic-highlight-guide) | Grammar, semantic classification and theme boundaries. |
| S69 | [Zed: TypeScript](https://zed.dev/docs/languages/typescript) | Native TS/TSX support, TS-server choices and existing formatter configuration. |
| S70 | [Zed: Language extensions](https://zed.dev/docs/extensions/languages) | Language-server registration/launch and existing language identities. |
| S71 | [Zed: Developing extensions](https://zed.dev/docs/extensions/developing-extensions) | Host-required procedural WASM adapter and pinned extension target/API. |
| S72 | [Zed: Semantic tokens](https://zed.dev/docs/semantic-tokens) | Optional modes, Tree-sitter composition and user-controlled styles. |
| S73 | [VS Code: Workspace trust](https://code.visualstudio.com/api/extension-guides/workspace-trust) | Restricted project execution and settings. |
| S74 | [Zed: Worktree trust](https://zed.dev/docs/worktree-trust) | Host trust boundaries for project-controlled executable settings. |
| S75 | [VS Code: Remote extensions](https://code.visualstudio.com/api/advanced-topics/remote-extensions) | Execution-host placement and remote compatibility boundaries. |
| S76 | [VS Code: Web extensions](https://code.visualstudio.com/api/extension-guides/web-extensions) | Browser-only runtime restrictions versus native child processes. |

### Review and implementation status

The document is a specification for phased development. Review disposition, exact reviewed file fingerprints and residual prototype gates are recorded in the companion review document. Nothing in this PRD states that performance targets have already been achieved or that a native/runtime integration has been implemented.
