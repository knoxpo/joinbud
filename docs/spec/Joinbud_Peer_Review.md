# Joinbud — PRD Peer Review and Resolution Record

**Date:** 12 December 2026  
**PRD version:** 1.4, with the version 1.0–1.3 review history retained below.  
**Final disposition:** accepted as a specification for phased implementation planning, with explicit prototype and release gates.  
**Scope:** architecture, requirements, API examples, implementation phases, technical constraints and acceptance criteria. No implementation or performance certification is implied.

**Review coverage:** sections 1–8 preserve the original three-agent version 1.0 review. Section 10 records the two-agent version 1.1 formatting, linting, interface and documentation review. Section 11 records the targeted version 1.2 Fumadocs amendment review. Section 12 records the version 1.3 Phase 1 routing amendment, retrospective integration, independent findings and final fingerprints. Section 13 records the version 1.4 language-server/editor amendment, host constraints and PH-04 clarification. Earlier fingerprints, scope wording and tool choices are historical; they are not presented as reviews or requirements for later revisions.

## 1. Version 1.0 artifacts and review fingerprints

Primary artifact: `Joinbud_PRD.md`. Supporting implementation entry point: `Joinbud_Coding_Agent_Handoff.md`.

The first complete draft fingerprint recorded during compiler peer review was:

```text
198b2c2e802762e881132b2ba202332f4b27824668c179dacb120bec4ac3a628
```

All three original reviewers independently checked the revised version 1.0 PRD with this exact SHA-256:

```text
362c82d5d36897417b053cc5e2cbcd36d1ab00cafeb8c9e875dd674769981b10
```

The reviewed version 1.0 PRD was 146,146 UTF-8 bytes. Its fingerprint can be reproduced with any SHA-256 tool. Changes after this fingerprint require a new review record for the affected scope; section 10 supplies that record for version 1.1.

## 2. Version 1.0 review method

The author used three separate agents with distinct responsibilities:

| Reviewer | Scope | Final result |
| --- | --- | --- |
| Runtime reviewer | DI ownership, signal semantics, React rendering, nested forms, validation, SSR, hydration and RSC | Approved with implementation prototype gates; five draft findings resolved. |
| Compiler reviewer | Rust/TS build split, Bun/Cargo/Vite, transforms, liveness/DCE, HMR protocol, tooling and phase consistency | Accepted for phased implementation planning; five draft findings resolved. |
| Compute reviewer | Rust/Go mapping, WASM consolidation, ABI/memory, execution/cancellation, native HMR, branches and performance protocol | Approved for phased planning; three draft findings resolved. |

Each reviewer first produced an independent architecture pre-review using primary documentation, then read the actual full draft, then checked the revised artifact. The author reconciled the findings into the PRD and requested focused final verification. The reviewers also checked the handoff for relevant inconsistencies.

This process is an independent-agent technical review. It is not external human review, a security audit, benchmark execution or a substitute for reviewing future code.

## 3. Verified alignment with the user's decisions

| User decision | Review conclusion |
| --- | --- |
| TypeScript runtime, React renderer, Rust build tooling | Preserved throughout; the Vite host adapter is thin TS, with Joinbud-specific compiler/CLI logic in Rust. |
| Bun workspace and Cargo workspace | Required in Phase 1, with locked dependencies and platform checks. |
| First phase has no WASM | Explicit prohibition includes compiler fallback paths and dormant application-compute dependencies. |
| Rust Compute second, Go third | Separate phase gates, branch lineage and optional packages preserve this sequence. |
| Functional services and signals | No mandatory classes/decorators; scoped closures and one runtime reactive graph. |
| Nested Signal Forms | Groups/arrays/subgroups, atomic arrays, stable row IDs, mutations, validation and submission are specified. |
| SSR and hydration | Phase 1 correctness requirements, including request separation, late boundaries and lifecycle cleanup. |
| Rust/Go source organization independent of final packaging | Generated application-level native entry; one compatible artifact per language/target by default. |
| Remove functions referenced only by dead TS callers | Explicit production acceptance case; import scanning alone is insufficient. |
| No per-function WASM instances/workers | Shared artifact/module caching and bounded explicitly owned execution contexts. |
| Performance comparisons across phases | Immutable tags/SHAs, frozen workload hashes, same-toolchain controls and feature-disabled variants. |
| Illustrations and coding-agent readiness | Fourteen Mermaid figures, requirement IDs, iteration dependencies, tests and kickoff handoff. |

The document visibly treats the isolated “Yew” wording as an ambiguity and uses React + Vite, matching the repeated no-WASM/TypeScript requirements. A literal switch to Yew would require a scope change; no reviewer treated it as already authorized.

## 4. Findings resolved in the version 1.0 draft

There were **13 formal version 1.0 draft findings: 3 high, 7 medium and 3 low**. All were resolved in the reviewed version 1.0 PRD. Severity reflects the consequence of an implementation following ambiguous text, not a discovered defect in an existing Joinbud codebase.

### 4.1 Runtime, React, forms and SSR

| ID | Severity | Finding | Applied correction | Evidence / acceptance |
| --- | --- | --- | --- | --- |
| RD-01 | High | React cleanup cannot synchronously identify a Strict Mode rehearsal versus final unmount; an active ancestor could also activate a new speculative lazy service. | Replay-safe deactivate/reactivate, explicit lifetime generations and bounded finalization; stage new work until its specific resolution is committed, even under an active root. | §6.3, A-05; final runtime verification accepted. |
| RD-02 | High | Throwing, rejected or cancelled validators could leave pending stuck, appear valid, or prevent sibling validation. | Each job settles its own bookkeeping; normalized blocking system failure; discriminated validation outcomes; stale rejection suppression; sibling jobs continue. | §11.3, A-16; final runtime verification accepted. |
| RD-03 | Medium | Mutation origin defaults and successful-save dirty/touched behavior were unspecified. | Imperative mutations default to program origin; DOM/user actions pass user origin. Both affect modified; dirty is origin-sensitive. Commit clears dirty/preserves touched; reset clears both. | §10.3, A-15/A-18. |
| RD-04 | Medium | Hydration snapshots had retention rules but no eviction policy for navigation/abandoned boundaries. | Payload/root/navigation generations, boundary completion or abandonment release, bounded fallback lifecycle and memory stress fixtures. | SSR-06, A-23, B-MEM. |
| RD-05 | Medium | A removed node's old handle could target a reconstructed row sharing its logical ID. | Bind handles to ID plus lifetime generation. Disposed handle reads/writes/subscriptions fail; old jobs cannot target the new node. | §10.4, A-15/A-16. |

Additional runtime observations were handled: editor-scoped placement of the form example; RSC host selection in the early compatibility ADR; no-validator validity and mode transitions; effect/observer failure isolation. Detailed algorithms remain gated before implementation merges.

### 4.2 Compiler, build and reachability

| ID | Severity | Finding | Applied correction | Evidence / acceptance |
| --- | --- | --- | --- | --- |
| C-01 | Medium | Re-evaluating service modules creates new token objects, and existing consumers can retain old service/action closures. | Development-only canonical module/export identity mapping; generation-aware scope updates; forwarding facade or explicit consumer remount; captured-action test. | HMR-02, A-27. |
| C-02 | Medium | Real bridges could enable additional JS elimination after the first native export set was chosen. | Bounded fixed-point regeneration/relink on a shrinking live set; fail on nonconvergence/incoherent growth; separate compute roots from necessary ABI/runtime exports. | §14.5, A-36. |
| C-03 | Medium | One numeric generation could mix builds or discard independent source/environment transforms. | Separate compiler session ID, per-source/environment revision and whole-build generation; echoed response identity and interleaving fixtures. | §13.2, COMP-02, A-26. |
| C-04 | Low | Explicit-hooks versus compiled-mode timing does not isolate a Rust-versus-TS compiler-language advantage. | Qualify comparisons as integration measurements; require equivalent transformations to make a causal language-speed claim. | §19.2. |
| C-05 | Low | Automatic tracking was only SHOULD despite being a central compiler delivery. | MUST support automatic tracking for the documented valid syntax subset; consumers may still choose explicit hooks and omit the compiler. | §8.3, iteration 1.7. |

### 4.3 Rust/Go Compute and phased delivery

| ID | Severity | Finding | Applied correction | Evidence / acceptance |
| --- | --- | --- | --- | --- |
| CDR-01 | High | A blanket “no Cargo/Go for TSX changes” promise is false when a TS edit makes a new native export reachable or changes its target/ABI. | Guarantee applies to unrelated edits with an unchanged satisfied compute closure. New requirements trigger codegen/relink if the current dev artifact cannot satisfy them. | §15.3, §19.5, A-27. |
| CDR-02 | Medium | The Rust example's string error lacked an exact common encoding distinct from traps/transport failures. | Stable failure categories; string error becomes DOMAIN_ERROR with message, not an inferred code. Distinct cancellation/timeout/input/backend/trap contracts. | §16.3. |
| CDR-03 | Low | Go browser entry/runtime pairing needed a concrete codegen instruction. | Generate a package-main entry, own callback/init lifetime, and include the support script matching the pinned Go toolchain; do not conflate js/wasm with WASI. | GO-04, iteration 3.2. |

## 5. Earlier architectural overclaims corrected before draft approval

The pre-reviews also prevented several unsupported assumptions from entering the final specification:

- Raw local `signal()` in arbitrary React render code is not automatically persistent. Explicit hooks and compiler-transformed syntax have separate contracts.
- A service factory is not promised to execute exactly once across discarded React attempts. Pure construction and activation are separate.
- Fine-grained subscriptions do not override React's props/context/parent scheduling or guarantee an exact global render count.
- Standard Schema validation does not provide a universal runtime shape inspector or safely decomposable per-field schemas.
- Dynamic provider lists and arbitrary escaping service objects cannot be universally pruned. The compiler keeps uncertain behavior and explains why.
- A bundler's retained-export metadata is a candidate integration mechanism, not proof of every call edge. Actual liveness fixtures are mandatory.
- One WASM asset is not one instance/memory everywhere. Worker/request isolation still has measurable costs.
- Async return values do not imply off-thread execution, nor does cancellation necessarily stop running native instructions.
- WASM and Go runtime replacement require staged generations; arbitrary native memory cannot be carried into a new module.
- NAPI/Bun or single-binary deployment support must be proven on a defined target matrix.
- Language choice is not evidence of faster applications or smaller bundles. Performance targets remain unmeasured design budgets.

These are documented constraints, not reductions of the user's required product scope.

## 6. Version 1.0 final verification outcomes

Each reviewer verified the same final fingerprint recorded in section 1.

### Runtime reviewer

All RD-01 through RD-05 are resolved and connected to acceptance cases. No critical/high specification blocker remains in the runtime/React/forms/SSR review scope. The reviewer accepted the explicit gates for committed scope publication, automatic observers, streaming snapshots and recursive type costs. A handoff sentence was synchronized to avoid suggesting React exposes a final-unmount flag.

### Compiler reviewer

All C-01 through C-05 are resolved. The supported syntax subset, safe DCE constraints, coherent build generations, final liveness fixed point, service identity and qualified benchmarks are consistent. The reviewer found the coding-agent handoff aligned with the no-WASM/no-Go Phase 1 contract.

### Compute reviewer

All CDR-01 through CDR-03 are resolved. The HMR native-closure exception, common failure envelope and Go entry/runtime requirements are explicit. The reviewer accepted consolidation, ABI ownership, cancellation, state transfer and phased benchmark requirements, and found the handoff consistent.

**Combined result:** ready to start iteration 1.0 after the owner supplies the repository/path. No unresolved formal finding remains in these review scopes. This result does not remove the implementation gates below.

## 7. Remaining implementation proof gates

| Gate | Why it remains | Required stage |
| --- | --- | --- |
| React committed/tentative ownership | The specification defines the outcome; a concrete algorithm must survive replay, suspension and abandoned resolutions. | Before adapter integration is accepted. |
| Automatic observer and fresh-prop semantics | Supported syntax must generate valid, concurrency-safe React behavior. | Before compiler-mode release. |
| RSC host and boundary snapshots | Context, transport and hydration lifecycle depend on a pinned host integration. | Phase 1 SSR/RSC iteration. |
| Form typing, aggregation and validation cost | Strong types and fine-grained state do not guarantee low compile/validation cost. | Forms iteration and benchmark gate. |
| Bundler liveness extraction | Alias/inlining/virtual-module/multiple-entry behavior must be demonstrated against the chosen version. | Phase 2 iteration 2.0. |
| Exact export fixed point | Final bridges must not alter reachability inconsistently or retain surplus public compute roots. | Phase 2 production build gate. |
| Native ABI/platform compatibility | Precision, codecs, loader behavior and ownership differ by backend. | Each advertised target. |
| Compute performance benefit | Download/initialization/transfer/queue overhead may exceed kernel savings. | Before performance claims. |
| Hot replacement under active jobs | Correct draining, stale suppression and compatible state preservation require real runtime tests. | Phase 2/3 HMR release. |
| Go browser/runtime bootstrap | Standard Go, WASI and TinyGo are not interchangeable execution contracts. | Phase 3 target gate. |

No agent should convert these into “already tested” statements. A proof that fails changes the implementation plan or supported capability; it does not justify silently dropping a correctness requirement.

## 8. Version 1.0 document validation performed by the author

- Checked all table-of-contents anchors against Markdown headings.
- Checked matching code fences and Markdown table column structure.
- Confirmed fourteen numbered Mermaid diagrams and no unsupported DIL UI syntax.
- Confirmed 29 mapped primary-source references, 43 acceptance-case IDs and 23 iteration rows.
- Confirmed that the final PRD fingerprint matches all three final verifications.
- Checked handoff alignment with phase boundaries and incorporated the final lifecycle/HMR wording corrections.

These are structural/source checks. A Mermaid rendering engine was not executed, and no Joinbud implementation tests or runtime benchmarks exist as part of this documentation task.

## 9. Using this record during implementation

Keep this record beside the PRD. Each code review should cite the relevant requirement/acceptance IDs, identify the actual reviewed commit and attach test/measurement evidence. At each phase checkpoint, create a new implementation review; do not reuse this specification approval as implementation sign-off.

The PRD is the complete source of requirements. The handoff is the short entry point for a coding agent, and this record explains the technical corrections behind the agreed architecture.

## 10. Version 1.1 — Formatting, linting and documentation amendment

**Date:** 12 December 2026.  
**Disposition:** accepted for phased implementation planning after targeted independent peer review.  
**Scope:** the owner's follow-up requirement for Biome formatting/linting, clear code comments, documented interfaces and generated API documentation, plus the agreed interface/type convention.

### 10.1 Version 1.1 reviewed fingerprint

Both amendment reviewers independently verified the actual final version 1.1 PRD at **180,284 UTF-8 bytes** with this SHA-256:

```text
d96f2d809305994a103db87c3dc52237624a886eaaac8d3806fa6befc6b2f9ff
```

The amended handoff was also checked for alignment. Its SHA-256 is:

```text
621171525851d45e2e82c3f4f9949ac0ec38733e2107a09da7f1e2a07975cf0b
```

The amendment draft reviewed before its two wording corrections had PRD fingerprint `ccd20fccdebc5a5797d579cde2fa1e6d5d668a83d605fd2838aa0f73104e6315`. The original three-agent review in sections 1–8 remains a historical record of version 1.0. These two reviewers reviewed the actual amendment and its context; this record does not claim that all three original reviewers performed a fresh full-document review of version 1.1.

### 10.2 Requirements added and connected to delivery

| Area | Amendment |
| --- | --- |
| Declaration convention | Interfaces for named object contracts; aliases for unions/derived expressions and documented exceptions. Consumer interfaces and aliases remain supported. |
| Biome | Pinned version/configuration, formatting ownership, explicit interface/import rules, reviewed rule selection and nonmutating CI; unsafe conversions are outside routine formatting. |
| Type/native checks | Full TypeScript checking remains separate. Rust uses rustfmt/Clippy/rustdoc; Go quality tooling begins in Phase 3. |
| Public documentation | Meaningful TSDoc on public exports, interfaces, members, callable signatures and overloads, with applicable behavior/lifetime/error/unit/default information. |
| Internal comments | Purpose, reasons and invariants rather than per-line narration or a comment-count quota. |
| Generated reference | TypeDoc/TSDoc, export/member coverage, correct per-package configuration, links, maintained examples and peer review of clarity. |
| Generated bridges | Native source comments and ABI metadata feed deterministic generated TS documentation; public declaration comments remain part of shipped contracts. |
| Enforcement | QUAL-01–QUAL-08, DOC-01–DOC-06 and acceptance cases A-44–A-51; root quality tasks; iteration 1.0 bootstrap; per-iteration and release completion gates. |
| Examples | Documented form/signal/protocol interfaces, cleaned imports/formatting, separated declaration and consumer excerpts, and native source-doc examples. |
| Handoff | Kickoff prompt, ordered tasks, done evidence, technical guardrails and completion reports now include the quality/documentation requirements. |

The TypeScript/React runtime, native Rust tooling, no-WASM Phase 1, Rust Compute Phase 2 and Go Phase 3 decisions are retained. The amendment introduces contributor/build requirements rather than a new runtime subsystem.

### 10.3 Targeted reviewers and findings

| Reviewer | Actual review scope | Final result |
| --- | --- | --- |
| Quality-tooling reviewer | §§5.4–5.7, Biome JSON/options, independent TS/native checks, TypeDoc limitations, CI/exclusions, iteration and A-44–A-51 changes, handoff | Accepted; no required correction found in this scope; final fingerprint verified. |
| Documentation-contract reviewer | Interface and comment conventions, public/member coverage, changed examples against existing semantics, generated docs, gates and handoff | Approved after two low-severity wording corrections; final fingerprint verified. |

| Finding | Severity | Correction | Resolution |
| --- | --- | --- | --- |
| DCR11-01 | Low | §10.2's invoice-number comment now attributes empty-value rejection to the §11.1 schema; it no longer implies a comment or schema-free field supplies required-value validation. | Resolved and verified. |
| DCR11-02 | Low | §6.1's service comment now identifies the lazy descriptor and state creation in its providing injector; it does not imply eager instantiation. | Resolved and verified. |

No unresolved critical, high, medium or low finding remains in the targeted amendment review. This statement concerns the reviewed specification, not an implemented product.

### 10.4 Document checks and implementation limits

The author checked Markdown code-fence balance and table column structure, existing table-of-contents anchors, contiguous acceptance IDs A-01–A-51, source IDs S01–S44, fourteen retained Mermaid diagrams, interface conversions in the targeted examples and JSON syntax of the Biome baseline. Web-source example lines were checked against the stated 100-column target. The final PRD and handoff fingerprints match the final review records.

This amendment did not install or execute a Joinbud repository, Biome, the full TS checker, TypeDoc/TSDoc, rustfmt/Clippy/rustdoc, Go formatting gates or a Mermaid renderer. Formatting and documentation examples were reviewed as specification text. The real pinned-tool schema/configuration, exported-member traversal, inferred-member declaration-comment retention, generated documentation and maintained-example execution remain explicit implementation acceptance requirements. A valid JSON example and a successful document review do not substitute for those checks.

Future changes must retain this review history, identify the actual new reviewed revision and obtain the review appropriate to the affected scope.

## 11. Version 1.2 — Fumadocs documentation platform

**Date:** 12 December 2026.  
**Disposition:** accepted for phased implementation planning after a focused independent-agent review.  
**Scope:** the owner's preference for Fumadocs instead of TypeDoc, while preserving source documentation, quality gates, full API coverage and the existing phase boundaries.

### 11.1 Current reviewed fingerprints

The reviewer read the actual amendment and handoff and verified these artifacts:

| Artifact | UTF-8 bytes | SHA-256 |
| --- | --- | --- |
| PRD version 1.2 | 189,916 | `4304e36e4ecca92b73c6ef78b84d27485c36636d35b46a4a6dc45ca2f505bcc0` |
| Coding-agent handoff aligned to 1.2 | 16,211 | `78e834c4f72c3b66d51067fc948536c7f0b886685f3f57b1f425a856e17b44b6` |

This was a targeted Fumadocs/documentation-pipeline review by one independent agent, not a claim that all earlier reviewers repeated the full architecture review. No correction was required in the scoped review, and no unresolved finding remains in that scope.

### 11.2 Verified decisions

| Area | Reviewed outcome |
| --- | --- |
| Product choice | Fumadocs owns the docs application and reference presentation. TypeDoc configuration and mandatory plugin/generator requirements are removed from the current PRD and handoff. |
| Workspace/host | Private `apps/docs` uses the official React Router/Vite integration, Bun workspace orchestration and pinned host/UI dependencies. No renderer switch or mandatory Next.js/RSC docs path is introduced. |
| Source comments | TSDoc-compatible comments remain required; the comment convention does not imply a TypeDoc dependency. |
| API extraction | Build-time Fumadocs object tables are supplemented by a bounded semantic API exporter for the actual public surface, including functions, overloads, callable interfaces and re-exports. |
| Coverage | Real package/member inventories are compared to generated records/pages independently of presentation filters. Unsupported public symbols fail explicitly instead of being silently omitted. |
| Tag semantics | The adapter preserves explanatory remarks, inherited documentation and links; type-table annotations and hidden rows cannot evade coverage. |
| Isolation | Docs UI assets belong to the docs app. TS/compiler/filesystem extraction remains build-time, and docs-only dependencies do not enter Joinbud consumer runtime packages. |
| Phase 1 | Explicit JavaScript highlighting/search plus output/network checks preserve the no-WASM boundary. A static site must emit actual pages/search artifacts rather than depend on an unshipped runtime route. |
| Delivery | DOC-03/DOC-07, quality commands, iteration 1.0, traceability, A-52–A-53 and the handoff consistently implement the chosen documentation plan. |

The technical review used official Fumadocs React Router/Vite, TypeScript table, highlighter and search documentation, Shiki engine documentation, and TypeScript compiler-API guidance. It did not assume that an object table is a complete API documentation engine or that every scaffolded optional dependency meets the phase boundary.

### 11.3 Validation and limits

The author checked balanced Markdown fences, table structure, table-of-contents links, the existing JSON baseline, all 53 acceptance IDs, all 49 source IDs and fourteen retained Mermaid figures. The obsolete TypeDoc configuration/options were checked out of the current implementation documents; mentions retained in sections 1–10 of this review record describe earlier revisions only. The final saved artifacts must match the fingerprints above.

No Fumadocs application, package install, API exporter, highlighter/search build or browser deployment was executed during this documentation amendment. Selected versions, lockfile/transitive dependency behavior, compiler-API compatibility, complete symbol extraction, standard-tag mapping, generated route/search behavior and the no-WASM output checks remain implementation acceptance requirements. Approval applies to the specification and does not certify those future implementation results.

## 12. Version 1.3 — First-party routing in Phase 1

**Date:** 12 December 2026.  
**Disposition:** accepted for specification planning and implementation kickoff, subject to the explicit prototype and release gates below.  
**Scope:** the owner's confirmation that Joinbud's custom functional router, including lazy routes, belongs in Phase 1; retrospective integration across the PRD, implementation handoff and review record. This is a specification amendment, not a working router delivery.

### 12.1 Final artifacts and review provenance

The reviewed implementation documents have these exact fingerprints:

| Artifact | UTF-8 bytes | SHA-256 |
| --- | ---: | --- |
| PRD version 1.3 | 273,179 | `305acff81861fdfd7be8dd0eb7feb133595646a92c8373ad41644a213f26de92` |
| Coding-agent handoff aligned to 1.3 | 28,564 | `1e58294f885fb912b6571b86e52f3bdeffe342c94341914403c966076076fc9e` |

The initial integrated routing draft was 270,865 bytes with SHA-256 `6bcad38fcffb73231692976818eb435a4754bab60be986625dd50d532b0e2f1a`; its handoff was 27,650 bytes with SHA-256 `cd44df7213731b4b55861b4e39ac3838c43705902cbd943db67a9aefc8d6da0f`. Review findings were corrected, then reviewers checked the revised files. A final one-character escape in an existing nullable ABI table cell was verified as a formatting-only delta from the previously approved PRD fingerprint `cd05459452812222e440bbb933716319ac4f8cbb6f4c3339fcd49795b23b9eb4`.

Three collaborating agents contributed, with authorship separated from independent approval:

| Contributor/reviewer | Authored work | Actual review responsibility and disposition |
| --- | --- | --- |
| Primary author | Cross-section PRD integration, phases, acceptance additions, reconciliation and this review record | Integrated the amendment, resolved findings, checked document structure and preserved historical records. Does not count self-review as independent approval. |
| Routing contract reviewer | New section 8A | Reviewed the surrounding root-authored integration and handoff, including tooling, reachability, CLI, benchmarks, phase dependencies and traceability. Scoped approval at the final fingerprints; did not independently approve the chapter it authored. |
| Retrospective reviewer | Revised coding-agent handoff | Independently reviewed the PRD against the v1.2 baseline, the routing chapter and cross-section consequences. Approved the final PRD for planning; did not self-approve the handoff. |
| Lifecycle reviewer | No sections owned or files edited; proposed clarifying wording during review. | Independently reviewed the routing chapter, lifecycle/SSR integration, phases, acceptance cases and handoff. Identified the two substantive execution-lane gaps below, verified their resolutions and approved the corrected specification/handoff. Also checked this record's factual account of that review. |

The reviewed scope has no unresolved blocking specification finding. This is independent-agent review, not external human approval, a security audit, execution of the future test suite or proof of performance. Earlier sections and fingerprints remain the historical records for versions 1.0–1.2; this section supplies the current v1.3 disposition.

### 12.2 Confirmed routing contract

| Area | Decision now recorded |
| --- | --- |
| Product ownership | Joinbud provides a first-party router in Phase 1. Application runtime behavior is TypeScript; Rust supplies build-time analysis/generation/diagnostics. |
| Phase boundary | Phase 1 retains Bun + Cargo + React + Vite with no WASM, Rust application compute or Go. Rust Compute remains Phase 2 and Go Compute Phase 3. |
| Optional consumption | The router is a required platform deliverable but an optional dependency for applications using only DI/signals/forms. The ordinary core imports must not include router listeners, manifests or server handlers. |
| Route structure | Explicit IDs are separate from paths; no redundant public `kind` field. Components, componentless groups, children, lazy children and outlets provide structural meaning. |
| Lazy routes | `loadChildren` and `loadComponent` remain distinct. Build-time inspection must preserve the browser's runtime lazy boundaries. |
| Types and parameters | Generated per-app contracts correlate IDs with composed inherited path parameters and query input/output types. Real TS/editor fixtures, bootstrap and invalidation are required. |
| Query data | Raw URL values, navigation input and parsed/defaulted output are different contracts. Explicit codecs own URL parsing and serialization; Standard Schema does not imply a reverse serializer. |
| Navigation API | Ordinary ID navigation infers ancestry and placement; explicit owner selection is reserved for relative or genuinely ambiguous instance work. |
| Outlets | Primary and named outlets are scoped by router root, owning route instance and local name. Addressable multi-outlet state must round-trip through a canonical URL. |
| Guards and resolvers | Functional callbacks receive stage-correct snapshots/injectors, path/query values and `abortSignal`. Current leave state remains distinct from candidate enter/resolve state. Joinbud guard lists execute sequentially under the defined execution-lane contract. |
| Forms and leave decisions | A documented runtime confirmation token/provider replaces the unexplained leave method. Confirmation is cancellable and non-destructive; a later failure cannot erase the current draft. |
| Recognition and errors | First complete eligible branch; scoped final wildcards; distinct invalid-input, unknown-ID, denial, missing-resource, lazy-error and cancellation results. |
| SSR/server navigation | Initial documents and later server data requests have explicit request scopes, independent authorization, execution lanes, generation checks, status timing and hydration rules. |
| Host separation | Fumadocs keeps its own React Router/Vite host. It does not choose the consumer router. The RSC fixture remains a separate host-specific claim, with one history owner. |
| Tooling and file authoring | The optional-to-consume file-convention module generates the same routing model. Rust discovery, TypeScript semantic tooling, route commands and HMR share coherent generations. |

The requirements are specified in section 8A as **ROUTE-01–ROUTE-25**, assigned to **1.R0–1.R6** in section 20.2 and covered by **A-54–A-80** in section 21.5. The 1.9 Phase 1 release now depends on the foundation and routing tracks. Earlier foundation iteration IDs remain stable.

### 12.3 Findings and resolutions

| Finding | Severity | Original issue | Resolution and evidence location |
| --- | --- | --- | --- |
| L1 | High | Independent server recognition could select another branch after browser checks had run, with no rule preventing stale approvals/data or retry loops. | ROUTE-22 bounds full-stack recognition to shared dual-host-compatible callbacks. The server independently matches, compares the expected plan before critical resolution and returns `route-match-conflict` on disagreement. Candidate work is discarded, current drafts remain, and no automatic same-URL retry occurs. ADR 16 specifies explicit bounded recovery. A-60/A-71/A-78 and the handoff reflect the rule. Verified closed by the lifecycle reviewer. |
| L2 | Medium | Initial SSR described client-only critical data but did not explicitly handle a client-only entry guard requiring a pre-display decision. | ROUTE-22 requires the same declared server/client fallback or a configuration error. Initial hydration keeps its original snapshot; later revalidation is a new navigation. A-72 and the handoff include the case. Verified closed by the lifecycle reviewer. |
| RET-01 / L3 | Low | Blank lines separated added routing rows from 14 Markdown table headers. | Removed the intra-table gaps in decisions, corrections, scope, demos, graphs, packages, CLI, metrics, variants, scenarios, budgets, risks, traceability and sources. Reviewers rechecked both implementation documents. |
| DOC13-01 | Low | An existing ABI table used an unescaped pipe in the nullable TypeScript type, creating an extra GFM column. | Escaped the pipe without changing the represented type. The document checker passes, and the final one-character fingerprint delta was verified. |

The cross-runtime recognition limit is intentional Phase 1 scope, not an implementation detail to silently relax. Lane-specific access guards remain supported. A future transparent rematching scheme needs a new contract and proof that it runs every applicable check for the new plan. An initial document request has no client-proposed plan; its accepted server plan is transferred for matching initial hydration.

### 12.4 Retrospective integration review

The reviewers compared the amendment with the actual v1.2 documents and followed consequences into existing requirements. Routing was not accepted merely as a standalone chapter.

| Existing area | Retrospective conclusion |
| --- | --- |
| Original requirements | Earlier signal, DI, form, validation, resource, SSR, compiler, compute, quality and documentation requirement IDs remain present. Relevant explanatory wording and release dependencies were deliberately amended. |
| Ownership model | The router extends the existing committed/provisional React and DI model. Retained ancestors stage candidate values without changing the displayed screen; old owners retain leases until safe retirement. |
| Cancellation | Abort propagation is paired with attempt-generation checks. Dynamic imports and arbitrary promises are not assumed cancellable; completed external mutations are not treated as reversible. |
| Forms and resources | Drafts survive rejected/superseded attempts. Resolver/resource authority, cache identity and revalidation must prevent fresh server data from silently overwriting edits. |
| Browser history | Rejected POP restoration, foreign entries, reentrancy, newer navigation intent, native links, scroll/focus and browser unload are explicit proof obligations. |
| Server lifecycle | Authorization and status-critical decisions precede header flush. Request ownership lasts through body completion/failure/abort, rather than ending when a streaming Response is constructed. |
| Build and liveness | Configured direct-linkable lazy routes are application roots even without an internal link. Static analysis must not turn them into eager imports or remove runtime-conditional alternatives. Phase 2 native liveness includes compute reachable through those live routes. |
| Types and HMR | Static route discovery and independent contract modules avoid circular callback inference. Type/client/server/handler generations remain coherent; failed updates preserve a visibly last-good runtime and fail freshness checks. |
| Package and docs boundaries | Separate router entry points preserve core adoption. Fumadocs dependencies and extraction remain docs/build concerns; no competing consumer router or automatic RSC implementation is introduced. |
| Measurements | The core and forms budgets retain their original scope. Optional-router bytes, matching, guard/data/import/commit timing, memory, SSR and typegen have separate equivalent-work scenarios and controls. No speedup is claimed from architectural choice alone. |
| Work sequencing | Seven explicit routing iterations have dependencies and exit evidence. Routing is not deferred to compute phases or hidden inside a small adapter task. The handoff distinguishes workspace setup from a completed router. |

### 12.5 Document checks performed

The primary author ran a read-only Markdown/identifier checker against the actual files. It checked UTF-8 content/fingerprints, fence balance, numbered-heading uniqueness, table row structure, local table-of-contents anchors, contiguous normative identifiers, source references and baseline identifier preservation. Reviewers also read the substantive changes and compared the baseline; identifier counts alone were not treated as architecture validation.

The PRD checks confirm:

- 25 distinct routing requirement declarations, **ROUTE-01–ROUTE-25**.
- 80 distinct acceptance cases, **A-01–A-80**, including 27 new routing cases.
- 26 decision rows and 23 risk rows, without missing or duplicated IDs.
- 62 primary-source rows, including 13 routing/tooling additions, with no unknown `Sxx` references.
- 17 Mermaid figures: the 14 retained illustrations plus R1–R3 for route generation, staged navigation and SSR/data requests.
- 27 valid table-of-contents anchors, 42 structurally consistent tables and 44 balanced fenced blocks.
- No unreplaced routing placeholder, duplicated numbered heading or missing baseline requirement identifier.

All three documents received fence/table/heading checks. The PRD's version, phase track and handoff wording were aligned; this review record preserves the historical sections and describes the final revision separately.

No Joinbud repository was implemented or executed. These checks did not run TypeScript/API examples, Biome, Rust tooling, a Fumadocs build, a browser, a Mermaid renderer, SSR hydration, route generation, routing tests or benchmarks. The code excerpts are contextual design fragments whose enclosing fixtures must be built and checked during implementation. The 80 acceptance cases are requirements for future evidence, not 80 passing tests.

### 12.6 Remaining implementation gates

| Gate | Required evidence before claiming completion |
| --- | --- |
| 1.R0: URL and route contract | Approve the exact auxiliary URL grammar, escaping/canonicalization, pathless/nested owner addressing, matching/query semantics, history recovery and server protocol ADRs before dependent core implementation. Illustrative URL notation is not the final grammar. |
| 1.R1 / 1.R5: Typed navigation | Prove clean bootstrap, correlated target/callback types, inherited parameters, positive/negative TS fixtures, language-service completions, supported lazy discovery and fresh deterministic generation. |
| 1.R2 / 1.R3: Ownership and React | Exercise provisional/current isolation, dirty-state protection, cancellation/dialog races, multi-outlet decisions, Strict Mode, suspension, commit leases and bounded scope retirement. |
| 1.R4: Server and hydration | Exercise independent authorization, recognition conflict handling, execution lanes, client-only fallback, direct data requests, manifest skew, preflush statuses, concurrent requests and actual stream termination. |
| 1.R5: Development changes | Demonstrate route additions/removals, changed query/provider contracts, cancelled obsolete work and coherent HMR recovery without mutation replay or dirty-state loss. |
| 1.R6 / 1.9: Phase 1 release | Supply all applicable acceptance evidence, router-disabled isolation, fresh consumer tests, package/docs checks, measured router budget and fair baseline comparisons. Resolve code-review blockers before the immutable phase checkpoint. |

The coding agent may start iteration 1.0 once the owner supplies the implementation repository. This planning approval does not bypass repository instructions, prototype decisions, execution evidence or the separate Phase 2/3 gates.

## 13. Version 1.4 — Native language server and editor integrations

**Date:** 12 December 2026.  
**Disposition:** accepted for specification planning and implementation kickoff, subject to the stated implementation and host-compatibility gates.  
**Scope:** the owner's request for Joinbud-specific LSP/editor support, including Zed and VS Code, in Phase 1 alongside the native compiler. This amendment adds a language-server delivery contract; it does not claim that an LSP or extension has already been implemented.

### 13.1 Reviewed artifacts and responsibilities

| Artifact | UTF-8 bytes | SHA-256 |
| --- | ---: | --- |
| PRD version 1.4 | 314,869 | `46a9f78dca953356e5fb2aa5e861a4a0af780db58ece674a355db2a077322e62` |
| Coding-agent handoff aligned to 1.4 | 37,383 | `7a0862d63791a5d48f9b1f4e4a82acd797485fc97846c921dc9b48a1956c5c3c` |

The prior saved v1.3 files were read and their identity/version/local bytes verified before editing. Copies were retained for the retrospective comparison. Earlier review fingerprints remain historical; the current requirements are those of PRD v1.4, including the explicit PH-04 editor-host clarification.

| Contributor/reviewer | Authorship | Actual review and result |
| --- | --- | --- |
| Primary author | PRD amendment, integration and this review record | Reconciled the owner request, primary-source findings, phases, tests and handoff; ran document-integrity checks. Self-review is not counted as independent approval. |
| LSP architecture reviewer | No section owned or files edited; supplied architectural recommendations | Independently read actual PRD/handoff and baseline changes. Approved their final fingerprints, with explicit protocol, generation, edits and resource proof obligations. |
| Editor-host reviewer | No section owned or files edited; supplied host research and recommendations | Independently checked VS Code/Zed boundaries, PH-04, provider ownership, phases and handoff. Approved the actual final fingerprints without a blocking host inconsistency. |
| Handoff author / retrospective reviewer | Authored the v1.4 handoff | Independently reviewed the PRD and its baseline diff, source/requirement structure and phase dependencies. Approved the PRD for planning; did not independently approve the handoff it authored. |

The new chapter and handoff received independent review from agents who did not own those deliverables. The editor-host reviewer also checked the factual account in this record. No post-integration blocking specification defect was identified; the constraints below had already been incorporated from the initial architecture/host research. Approval is not external human review, an executed editor integration, a security audit or a measured performance result.

### 13.2 Design gaps and constraints resolved

| Issue identified before integration | Resolution in v1.4 |
| --- | --- |
| Generated route types could be mistaken for an implemented Joinbud language server. | LSP-01 establishes a real native process, editor lifecycle, capabilities and host proof. Section 18.3, 1.L0–1.L4 and A-81–A-96 make it mandatory Phase 1 scope. |
| Compiler and editor could implement divergent analysis or confuse their protocols. | LSP-02 shares binding-aware Rust rules and source mappings while keeping compiler RPC, LSP, session overlays and build generations separate. |
| A second language server could appear to replace normal TS syntax/type checking or Biome. | LSP-03/07/14 assign ordinary language semantics to TypeScript, formatting/lint ownership to Biome and bounded framework knowledge to Joinbud. TS plugins are not a new syntax/tsc mechanism. |
| An unsaved route known to Joinbud could be rejected by the host's stale generated TypeScript map. | LSP-08 separates four generations. The baseline keeps typed completion aligned with the last successful contract and marks edits pending until save/typegen. Stronger virtual overlays need proof in the actual host TS service. |
| Sparse semantic tokens or broad rename/completion registration could suppress existing providers. | LSP-12–LSP-15 require per-feature host arbitration, ordinary TS rename, explicit framework refactors and tested optional highlighting. No universal provider merge assumption. |
| Zed custom registration is not a native-only artifact. | PH-04 explicitly permits the thin host-required WASM adapter, isolated from native analysis, compiler/runtime code and application assets. Separate build/workspace/audit requirements appear throughout the PRD and handoff. |
| Static inspection could overstate dynamic DI/outlet/reference knowledge or execute app code. | LSP-06/09/11/18 bound the analyzed graph, preserve dynamic uncertainty and prohibit application execution merely to inspect source. |
| LSP delivery might be postponed to Rust Compute or counted complete after a protocol mock. | The Phase 1 release depends on all editor iterations and actual VS Code/Zed workflows. Later phases add compute metadata without replacing the base editor work. |

### 13.3 Explicit Zed host-adapter clarification

Official Zed documentation describes procedural extension code compiled to WebAssembly, including language-server registration/launch. The native executable launched by that adapter is a separate process. Sources S70/S71 establish this distinction; the initial claim that every Phase 1 tooling artifact could be globally WASM-free would not accurately describe the requested Zed integration.

The amendment therefore records a narrow implementation choice, disclosed in the conversation: **only the Zed host-mandated registration/launch adapter is allowed by PH-04**. This is not described as an explicit user decision to introduce application WASM or move compute into Phase 1.

The native Rust LSP, compiler and shared analyzer remain native. The adapter contains no framework analysis, runtime or compute engine. Default app/docs/native-tool builds remain independent of its WASM target. Its separate/excluded Cargo workspace and explicit adapter build are required; a blanket exemption for editor/devtools outputs is prohibited. The scanner must audit the actual artifact and dependency graph and reject leakage into consumer or deployed application outputs. Phase 2 Rust Compute and Phase 3 Go remain unchanged.

D-05/D-29, PH-04, workspace requirements, LSP-15/16, A-01/A-92, traceability and the handoff use the same boundary. Historical no-WASM wording in earlier review sections records the prior revision and does not override the clarified current scope.

### 13.4 Retrospective integration conclusions

| Area | Verified conclusion |
| --- | --- |
| Phase accounting | 1.L0–1.L4 is additional required Phase 1 work; 1.9 depends on foundation, routing and editor evidence. No cyclic dependency makes portable R5 route generation wait for a completed LSP. |
| Existing product | DI, signals, recursive forms, resources, routing, SSR, compiler, later compute and quality/documentation requirements remain present. Original normative identifiers are retained. |
| Mandatory versus optional | Joinbud must deliver the LSP and tested VS Code/Zed integrations, while application consumers need not install an extension. Optional semantic colors/live overlays do not weaken required diagnostics, completion/hover, source navigation and supported actions. |
| Type authority | TypeScript still supplies ordinary TSX semantics and generated app contracts remain usable without the Joinbud adapter. No Rust TypeScript checker or universal tsserver middleware is implied. |
| Editor state | Unsaved buffer revisions, analysis generations, generated contracts and executing builds are separate. Source inspection neither publishes runtime state nor saves user buffers implicitly. |
| Source operations | Framework references and route-ID refactors are bounded to recognized declarations/static references, use source origins and version checks, and preserve ordinary TS symbol rename. |
| Highlighting | Existing grammars and colors remain the default. Optional semantic classification requires a proven host ownership strategy; colors remain user/theme controlled. |
| Packaging and trust | Native binary selection, explicit installation, restricted project settings, structured argv and separate Zed artifact checks are required. Browser-only editor support is not inferred from desktop support. |
| Performance | Added editor CPU/memory/process/latency costs are measured independently from application bundle/runtime costs, with equivalent enabled/disabled workloads. Rust does not establish zero overhead. |
| Future compute | LSP-20/A-96 add Rust/Go bridge and source-origin support in the appropriate later phase and retain rust-analyzer/gopls responsibility for their languages. Cross-language rename is not assumed safe. |

### 13.5 Document checks and limits

The primary author ran the Markdown/identifier checker against the actual revision. Independent reviewers also read the substantive additions and compared the baseline. The PRD contains:

- **20** distinct LSP requirements, LSP-01–LSP-20, and all **25** routing requirements.
- **96** acceptance cases, including **16** new editor cases A-81–A-96.
- **29** decisions, **29** risks and **76** primary-source entries, with no missing/duplicate IDs or unknown source references.
- **18** Mermaid figures, including E1 for shared compiler/editor analysis.
- **45** structurally consistent tables, **45** balanced fenced blocks and **27** valid table-of-contents anchors.
- No duplicated numbered heading, missing baseline identifier or unreplaced amendment placeholder.

All three documents received structural checks. These checks concern the written specification, not executable behavior. No Joinbud repository, native LSP, TypeScript semantic bridge, VS Code/Zed extension, protocol implementation, benchmark or Mermaid renderer was executed. No extension was published. The acceptance cases are required future evidence, not passing test results.

Current official Microsoft/TypeScript/LSP and Zed sources were used for host constraints. Exact supported versions, OS/CPU combinations, client capabilities and the Zed target must still be pinned and tested during implementation. The 3.17 protocol subset is an initial compatibility baseline, not a claim that it is the latest specification.

### 13.6 Remaining implementation gates

| Gate | Evidence still required |
| --- | --- |
| 1.L0 — Host and ownership contract | Actual native-process registration prototypes in both editors; chosen capability/feature matrix; generation visibility; binary/trust policy; PH-04 build isolation; baseline corpus. |
| 1.L1 — Document engine | Correct protocol lifecycle, UTF-16/negotiated positions, unsaved changes, cancellation, diagnostics cleanup, project resolution, CLI parity and bounded sessions. |
| 1.L2 — Framework features | Useful and accurate diagnostics, completion/hover, source navigation/references and explicit safe edits; host TypeScript coherence; documented unsupported dynamic behavior. |
| 1.L3 — Host integration | Preserve normal TypeScript/Biome behavior, prove selectors/triggers/fallbacks, actual settings/activation/restart workflows and isolated Zed adapter packaging on the support matrix. |
| 1.L4 / 1.9 — Release | All applicable editor acceptance cases, fresh installations, Fumadocs documentation, resource/latency measurements, tool-isolation audits and independent implementation review. |
| Phase 2/3 — Native contract extensions | Versioned bridge/ABI/build-state/source-origin fixtures for Rust, then Go; no unproven cross-language refactor or new toolchain requirement for disabled features. |

Safe multi-file actions must negotiate host edit capabilities, check closed-file freshness and handle failed/partial edit application honestly. Generic LSP alone does not guarantee atomic workspace edits. Optional semantic tokens or fully live virtual declarations remain unavailable until their specific host proof passes; required baseline editor features cannot be deferred behind those optional enhancements.

The final disposition is that the specification and handoff are ready to guide implementation once the owner supplies the target repository. The future implementation must satisfy these gates before claiming working LSP support, supported editors or performance improvements.
