# Code documentation

This page lists the documentation rules from PRD §5.5–5.6 and how this repository enforces each one. A rule marked "review only" has no automated check; reviewers apply it. Tooling choices are recorded in [ADR-12](decisions/ADR-12-quality-and-docs-tooling.md).

## TypeScript public API

Every symbol reachable from a `packages/*` or `packages/gate/*` export needs a TSDoc `/** ... */` comment. This includes interface members, callable signatures, overloads, and members of inferred return types.

Enforced by `apps/docs/scripts/coverage.ts`, run by `bun run docs:check` and `bun run docs:generate`:

| Rule                                                                                                                 | Failure message                                                         |
| -------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Each exported declaration and member has a non-empty summary                                                         | `Missing TSDoc for <name>`                                              |
| Each type parameter has `@typeParam` with text                                                                       | `Missing @typeParam <name>`                                             |
| Each parameter has `@param` with text                                                                                | `Missing @param <name>`                                                 |
| The comment parses with `@microsoft/tsdoc` without errors                                                            | the parser's message                                                    |
| Each `{@link ...}` resolves to a package-local name, qualified export or member (`apps/docs/scripts/check-links.ts`) | `Unresolved API link <target> on <name>`                                |
| Each callable or constructible export is used by a checked example                                                   | `Missing checked runtime examples for <package>!<name>`                 |
| Each package has at least one checked example                                                                        | `Missing checked example for <package>`                                 |
| The checked-in `apps/docs/api-inventory.json` matches the sources                                                    | `Stale API inventory. Run bun run docs:generate and review the change.` |

Re-exports, inherited members, recursive types and overloads are followed rather than skipped. Regression tests for these rules are in `apps/docs/scripts/coverage.test.ts`.

Write the summary as observable behavior, not a restatement of the name. Use these tags where they apply (review only):

- `@returns`: snapshot or mutability, and who owns a returned handle or cleanup function.
- `@defaultValue`: the actual default.
- `@throws`, plus rejection, cancellation and stale-result behavior.
- `@remarks`: reactive tracking, batching, scheduling, lifetime, and browser/server/RSC availability.
- `@example`: for nontrivial entry points, pointing at a file in `apps/docs/examples`.
- `@deprecated`: with the replacement.

Do not repeat TypeScript types in `{Type}` annotations. Do not describe a `readonly` type as frozen unless the runtime freezes it. Do not add filler `@returns` to `void` functions.

## Examples

Examples live in `apps/docs/examples/*.ts(x)` and import from package entry points. `bun run examples:check` type-checks them with `apps/docs/tsconfig.json` and executes each file; an exception or failed assertion fails the gate. An example that only imports a symbol without using it does not count as coverage.

## Declarations

Biome enforces `interface` for object type declarations (`useConsistentTypeDefinitions`) and `import type` for type-only imports (`useImportType`). Use `type` for unions, tuples, mapped and conditional types. A deliberate object alias needs a narrow suppression comment with the reason (QUAL-02, QUAL-06).

## Internal comments (review only)

Internal modules and nontrivial helpers explain their responsibility and invariants: why an ordering, ownership rule, stale-result check or limit exists. Do not narrate obvious statements. A temporary workaround names its reason, the issue or ADR, and when it can be removed. A stale comment is a defect.

## Rust

Each first-party crate root declares `#![deny(missing_docs, rustdoc::broken_intra_doc_links)]` (`crates/joinbud-analysis/src/lib.rs`, `crates/joinbud-compiler/src/lib.rs` and `src/main.rs`, `crates/joinbud-cli/src/main.rs`). `editors/zed/src/lib.rs` denies `missing_docs` with one narrow `allow` on the host-required export.

- `///` on public items, fields and variants; `//!` on crates and modules.
- `# Errors`, `# Panics` and `# Safety` sections where they apply (review only; there is no `unsafe` in first-party crates today).
- `bun run docs:check` runs `cargo doc --workspace --no-deps` with `RUSTDOCFLAGS=-D warnings` and `cargo test --workspace --doc`.
- `bun run lint` runs Clippy with `-D warnings`; `bun run format:check` runs `cargo fmt --check`.
- `tests/native-quality.test.ts` proves these gates fail on a missing doc, a broken intra-doc link, a failing doctest and format drift.

## Generated code

Generated route contracts (`.joinbud/routes.ts`) carry source and tool fingerprints and are checked by `bun run routes:check`. Edit the route source or generator, not the output. Generated declarations for compute bindings (DOC-06) start in Phase 2. Go rules (DOC-05) start in Phase 3.

## The docs app

`bun run --cwd apps/docs check` (part of `docs:check`) runs, in order: build packages, `generate.ts --check`, `tsc`, `coverage.test.ts`, every standalone example, `vite build`, then `check-assets.ts`, which verifies the built search index. Generated reference data is written to `apps/docs/.source/`. `apps/docs/scripts/guides.ts` publishes `apps/docs/content/architecture.md` and every top-level `docs/*.md` except `status.md` as guide pages. It fails on a relative link that does not resolve to a repository file, so links in those files must point at real files. `docs/decisions/` and `docs/reviews/` are linked to, not published.

Related checks: `tests/quality.test.ts` shows that Biome format, lint and import organization and `tsc` each reject a representative defect.
