# ADR-19: VS Code and Zed adapters, binary and trust policy, PH-04 isolation

- Status: Accepted (host evidence gaps listed under Consequences)
- PRD: §23.2 item 19, D-29, LSP-13–LSP-16, LSP-18, PH-04
- Detail: [editor architecture](../editor.md), [Zed verification](../zed-verification.md)

## Context

Adapters must stay thin, leave TypeScript and Biome in charge of their features, never let a project choose the executable, and keep Zed's WASM requirement out of every other build.

## Decision

- Feature ownership: TypeScript owns TS syntax, types, completion and rename; Biome owns formatting, lint and import organization; Joinbud owns framework diagnostics, route IDs, outlet names, hover, navigation and explicit route-ID refactors. Joinbud registers no formatter and ships no semantic tokens.
- VS Code (`editors/vscode/extension.cjs`, `vscode-languageclient`): `joinbud.serverPath` is machine-scoped, default `joinbud` on `PATH`. Activates only in trusted workspaces containing `joinbud.routes.json` or a `package.json` naming `@joinbud/*`. Failed start shows an Open Settings action; a restart command exists.
- Zed (`editors/zed`, `zed_extension_api` 0.7.0): registered for TypeScript and TSX beside the selected TS server. **Resolves `joinbud` from the worktree `PATH` only.** `lsp.joinbud.binary.path` is intentionally unsupported because project `.zed` settings merge into it, which would let a repository choose the executable (LSP-18). Arguments are fixed to `lsp --stdio`; no environment is forwarded.
- PH-04: `editors/zed` is excluded from the root Cargo workspace and has its own `Cargo.lock` and `rust-toolchain.toml` (Rust 1.100.1 plus `wasm32-wasip2`). The root toolchain has no WASM target.
- `bun run build:editor-adapters` builds the adapter for `wasm32-wasip2`, runs Clippy, and fails if `cargo tree` lists `joinbud-analysis`, `joinbud-compiler` or `joinbud-cli`.

## Alternatives considered

- Honour `binary.path` in Zed: project settings could select an arbitrary executable.
- Embed the analyzer in the Zed WASM module: breaks PH-04 and duplicates the native analyzer.
- Replace the TS server: loses ordinary TypeScript features.

## Consequences

Zed users must put `joinbud` on `PATH`. The VS Code host test now asserts Joinbud route diagnostics, hover and definition in the real host. Open gap: Zed evidence is one interactive session with rename, multi-root and restart unmeasured.

## Evidence

- `bun run build:editor-adapters`.
- `bun run test:editor:vscode` (`scripts/vscode-test.ts`), `bun run test:editor:zed` (`scripts/zed-test.ts`); records in `benchmarks/iteration-1.L4/zed-diagnostics.json` and `zed-interactive.json`.
