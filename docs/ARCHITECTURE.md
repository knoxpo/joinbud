# Architecture

This page maps the repository as it exists on the Phase 2 branch. The requirements are in the [PRD](specification/v1.4/Joinbud_PRD.md). Decisions and their evidence are in [decisions](decisions/README.md). Where this repository differs from the PRD's proposed layout, see [ADR-21](decisions/ADR-21-repository-shape-deviations.md).

## Workspaces

- Bun workspaces (root `package.json`): `apps/*`, `packages/*`, `packages/gate/*` (feature flags), `editors/vscode`. One `bun.lock`.
- Cargo workspace (root `Cargo.toml`): `crates/joinbud-analysis`, `crates/joinbud-compiler`, `crates/joinbud-cli`. One `Cargo.lock`, toolchain in `rust-toolchain.toml`.
- `compute/` is a separate Cargo workspace with its own toolchain file (adds `wasm32-unknown-unknown`): the `joinbud-compute` SDK crate, its macros and the test fixtures. The root workspace and the CLI do not depend on it ([ADR-09](decisions/ADR-09-native-linking.md)).
- `editors/zed` is a separate Cargo workspace with its own lockfile and toolchain file. It is not a member of the root workspace (PH-04, [ADR-19](decisions/ADR-19-editor-adapters.md)).

All JS packages publish ESM with declarations through their own `build` script.

## Runtime packages

These are imported by applications and may appear in browser or server bundles.

| Package             | Responsibility                                                                                      | Depends on                                                        |
| ------------------- | --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `@joinbud/signals`  | Signals, computed values, batches, effects, reactive scopes                                         | nothing                                                           |
| `@joinbud/di`       | Tokens, providers, injector hierarchy, service lifetimes                                            | signals                                                           |
| `@joinbud/react`    | `InjectionProvider`, `useInject`, signal hooks; `./router` export for routing components            | di, signals; peer `react`; optional peer `@joinbud/router`        |
| `@joinbud/forms`    | Recursive form nodes and validation; `./react` field bindings                                       | signals, `@standard-schema/spec`; peers `@joinbud/react`, `react` |
| `@joinbud/resource` | Async resources, cancellation, retries, caches, actions                                             | signals                                                           |
| `@joinbud/store`    | Structured stores, reactive maps and sets                                                           | signals                                                           |
| `@joinbud/interop`  | Observable adapters; `./rxjs`                                                                       | signals; optional peer `rxjs`                                     |
| `@joinbud/http`     | Fetch client with interceptors                                                                      | nothing                                                           |
| `@joinbud/router`   | URL grammar, matcher, navigation, guards, resolvers; `./server` for document and data requests      | di                                                                |
| `@joinbud/ssr`      | Request scopes, snapshot codec, streaming; `./server`, `./node`, `./rsc` (`react-server` condition) | di; peers `react`, `react-dom`                                    |
| `@joinbud/compute`  | Optional. Codecs, lazy WebAssembly loading, worker queue, generations; `./resource`, `./process`    | nothing; `./resource` uses resource                               |

Dependencies point downward toward `@joinbud/signals`. No runtime package depends on a build or editor package. The React router binding is moving from `@joinbud/router/react` to `@joinbud/react/router` on this branch ([ADR-14](decisions/ADR-14-route-ownership-and-guards.md)).

## Build and development packages

| Package             | Responsibility                                                                                       | Depends on                                                              |
| ------------------- | ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `@joinbud/compiler` | JS host for the native compiler process (framing, timeouts, restart); shared compute build helpers   | nothing at runtime; spawns `joinbud-compiler` and, for compute, `cargo` |
| `@joinbud/vite`     | Vite plugin (`joinbud`); `./hmr` for `joinbudHotDescriptors`; compute bindings, liveness and linking | compiler, `magic-string`; peer `vite`                                   |
| `@joinbud/bun`      | Bun plugin and `build()` with the same compiler features, including compute                          | compiler                                                                |
| `@joinbud/devtools` | `inspectRuntime`, `createHotRegistry` for development                                                | di                                                                      |

These must not be imported from runtime barrels. `scripts/phase-dependencies.ts` treats them as tools and `bun run analyze` checks that they and any WASM, compute or Go path are absent from the output of applications that do not use compute.

## Native crates

| Crate              | Responsibility                                                                                                                                                                                                 | Depends on                       |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| `joinbud-analysis` | Shared framework analysis on Oxc: route catalog, route project loading, DI and component facts, transforms, rule codes, Rust compute discovery and generated bindings                                          | Oxc 0.162.0 crates, `serde_json` |
| `joinbud-compiler` | `joinbud-compiler` binary and library: framed stdio protocol, transforms, route contract generation, `computeDiscover` and `computeEntry` (entry source and its Cargo manifest, read through `cargo metadata`) | analysis, `sha2`                 |
| `joinbud-cli`      | `joinbud` binary: `create`, `dev`, `check`, `build`, `preview`, `test`, `bench`, `analyze`, `doctor`, `package`, `compute check/inspect/build`, `routes generate/check`, `lsp --stdio`                         | analysis, compiler, `url`        |

Direction: `joinbud-cli` → `joinbud-compiler` → `joinbud-analysis`. Both the compiler and the language server call the same analysis code, so rule codes and spans agree ([ADR-18](decisions/ADR-18-language-server-and-shared-analysis.md)).

## Build time versus runtime

- Runtime: TypeScript compiled to JavaScript, React as renderer. Applications run without the native tools (`apps/compiled-routes/fallback.mjs`).
- Build time: `@joinbud/vite` starts one `joinbud-compiler` process per Vite session for marked components and route contracts ([ADR-06](decisions/ADR-06-native-compiler-protocol.md)). `joinbud routes generate` writes each app's `.joinbud/routes.ts` from `joinbud.routes.json` ([ADR-15](decisions/ADR-15-route-discovery-and-typegen.md)).
- Documentation build: `apps/docs` reads package sources with the TypeScript API, writes generated API pages, and builds a Fumadocs site. Extraction code stays at build time.

## Editor tooling

| Location                                                                                     | Role                                                                                                |
| -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `crates/joinbud-cli/src/editor.rs`, `documents.rs`, `routes.rs`, `generations.rs`, `wire.rs` | Native language server behind `joinbud lsp --stdio`                                                 |
| `crates/joinbud-analysis`                                                                    | Analysis shared with the compiler                                                                   |
| `editors/vscode`                                                                             | Thin VS Code extension (`extension.cjs`, `vscode-languageclient`)                                   |
| `editors/zed`                                                                                | Zed registration and launch shim, built for `wasm32-wasip2` only by `bun run build:editor-adapters` |

TypeScript and Biome keep their own editor features. Joinbud adds framework diagnostics, route completion, hover, navigation and route-ID refactors ([ADR-19](decisions/ADR-19-editor-adapters.md)).

## Applications and fixtures

| App                    | Purpose                                                    |
| ---------------------- | ---------------------------------------------------------- |
| `apps/baseline`        | Plain React/Vite baseline for SSR and benchmark comparison |
| `apps/ownership`       | DI and React ownership fixture; core size scenario         |
| `apps/invoice`         | Forms, router and React outlets in one application         |
| `apps/streaming`       | Bun and Node streaming SSR and selective hydration         |
| `apps/rsc`             | Pinned React Server Components host fixture                |
| `apps/compiled-routes` | Native compiler and generated route contract consumer      |
| `apps/docs`            | Private Fumadocs documentation site and API inventory      |

## Phase boundary

Compute is optional. An application that does not name a crate gets no WASM, compute runtime, worker or manifest in its output, and the default Cargo tree does not contain the compute SDK (D-05, A-40). No Go toolchain is used anywhere. The Zed adapter is the one WASM artifact outside compute (PH-04). Checks:

- `bun run analyze` (`scripts/analyze.ts`): built assets and the default Cargo tree.
- `tests/phase-dependencies.test.ts`: runtime dependency closure.
- `bun run build:editor-adapters`: the Zed adapter's dependency tree contains no Joinbud analysis, compiler or CLI crate.

Phase 2 (Rust compute) is on this branch; see the [compute guide](../apps/docs/content/docs/compute.md) and ADR-07 to ADR-10. Phase 3 (Go) starts from the accepted Phase 2 commit; see [ROADMAP](../ROADMAP.md).
