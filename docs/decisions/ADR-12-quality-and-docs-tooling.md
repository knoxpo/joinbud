# ADR-12: Formatting, lint, TSDoc and documentation tooling

- Status: Accepted
- PRD: §23.2 item 12, D-17, D-18, D-19, §5.4–5.7
- Detail: [code documentation conventions](../CODE_DOCUMENTATION.md)

## Context

The PRD requires one formatter/linter for web sources, separate type checking, enforced public documentation, a Fumadocs reference site with JS-only highlighting and search, and checked examples, all resolved in iteration 1.0.

## Decision

- Biome 2.6.10 with one root `biome.json`: 2 spaces, 100 columns, single quotes, semicolons, trailing commas, `useConsistentTypeDefinitions` (interface) and `useImportType` as errors. Excluded paths are listed in `files.includes` (generated output, archived benchmark JSON, figure SVGs, `docs/spec`).
- TypeScript 7.0.2 `tsc` runs as a separate gate (`bun run typecheck`).
- Rust: `rustfmt`, Clippy with `-D warnings`, `#![deny(missing_docs, rustdoc::broken_intra_doc_links)]` on each first-party crate root, rustdoc and doctests in `docs:check`.
- Docs host: private `apps/docs`, Fumadocs Core with React Router on Vite. Generated API pages come from a first-party inventory (`apps/docs/scripts/coverage.ts`, using `@microsoft/tsdoc` and the TypeScript 6.0.3 API), not TypeDoc. Highlighting uses Shiki's JavaScript RegExp engine (`apps/docs/scripts/generate.ts`); search uses FlexSearch (`apps/docs/src/search.ts`). `apps/docs/scripts/check-assets.ts` checks the built output and search index.
- Examples live in `apps/docs/examples` and are type-checked and executed by `bun run examples:check`.
- There is no root `tsdoc.json` (listed in PRD §5.1); the TSDoc profile is the parser default used by the coverage script.

## Alternatives considered

- Prettier plus ESLint: two tools over the same files, against QUAL-01.
- TypeDoc: D-19 makes it optional; it does not cover the required coverage checks on its own.
- Oniguruma/WASM highlighting: forbidden in Phase 1 (D-05).

## Consequences

`bun run quality` is the single gate (see [CONTRIBUTING](../CONTRIBUTING.md)). Markdown is formatted by Biome only where the pinned version supports it.

## Evidence

- `tests/quality.test.ts`: format, lint, import organization and TS2322 each reject a defect.
- `tests/native-quality.test.ts`: missing docs, broken intra-doc link, failing doctest and format drift fail.
- `apps/docs/scripts/coverage.test.ts`: missing member and parameter docs, malformed TSDoc, renamed links, unused-import examples.
- `bun run quality`, `bun run --cwd apps/docs test:browser`.
