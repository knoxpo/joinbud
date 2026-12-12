# ADR-15: Route discovery, typegen, query policy and file conventions

- Status: Accepted. `joinbud routes inspect [--json]` lists IDs, paths, owners, lazy boundaries, policies and entry eligibility (test `routes_inspect_reports_ids_paths_lazy_boundaries_owners_and_eligibility`).
- PRD: §23.2 item 15, D-21, D-22, D-23, WS-07
- Detail: [compiler guide](../compiler.md)

## Context

Each application needs its own typed route map that correlates IDs, inherited parameters and query codecs without importing lazy modules, plus freshness checks that never rewrite source silently.

## Decision

- Configuration is `joinbud.routes.json` beside the app's `package.json`: `entry` (explicit `defineRoutes` module, export `routes` by default or `exportName`) and/or `files` (convention directory).
- `joinbud routes generate` writes `.joinbud/routes.ts` with `routes`, `lazyAncestors`, `NavigationTarget` and typed policy aliases (`CanActivateFn`, `CanDeactivateFn`, `ResolveFn`), stamped with input and tool fingerprints. `joinbud routes check` fails on missing or stale output. Code: `crates/joinbud-compiler/src/generate.rs`, `crates/joinbud-analysis/src/routes.rs`, `route_project.rs`.
- File conventions: `page.tsx`, `layout.tsx`, `route.ts` (literal ID), `[param]` directories, `@name` for named outlets. Literal siblings sort before parameters. Both authoring modes produce one model; duplicate IDs fail.
- Query policy: each codec parser receives the raw repeated values, or an empty list when absent, so defaults and required errors live in the codec. Unknown keys stay in the raw query map.
- Dynamic routes outside the static subset use the runtime router directly; the generator reports unsupported shapes.
- The Vite plugin option `routes: true` regenerates before bundling and on watched changes.

## Alternatives considered

- Global module augmentation of a single route registry: breaks multiple apps in one workspace.
- Runtime-only types: navigation targets widen to `string`.
- Evaluating route modules to discover routes: executes untrusted code (LSP-18).

## Consequences

Contributors run `bun run routes:generate` after route edits; CI runs `routes:check`.

## Evidence

- `bun test tests/compiler-routes.test.ts`.
- `bun run routes:check` over every `{apps,packages}/*/joinbud.routes.json`.
- `bun apps/compiled-routes/verify-browser.mts`.
