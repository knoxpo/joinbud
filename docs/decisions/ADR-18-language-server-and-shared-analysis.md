# ADR-18: Language server protocol subset and shared analysis boundary

- Status: Accepted
- PRD: §23.2 item 18, D-27, D-28, LSP-02–LSP-09, §5.1–5.2
- Detail: [editor architecture](../editor.md)

## Context

LSP-02 requires the compiler, `joinbud check` and the language server to share one analyzer while keeping separate editor state. PRD §5.1 proposes a separate `crates/joinbud-lsp` crate.

## Decision

- Shared analysis lives in `crates/joinbud-analysis` (Oxc parser and semantic crates, pinned at 0.162.0). `joinbud-compiler` and `joinbud-cli` both depend on it. It owns route and DI facts, rule codes and spans. It does not implement a TypeScript type system.
- **Deviation from PRD §5.1:** the language server is implemented inside `crates/joinbud-cli`, not a separate `joinbud-lsp` crate: `src/editor.rs` (session and requests), `src/documents.rs` (overlays and position encoding), `src/routes.rs` (route catalog shared with the saved checker), `src/generations.rs` (saved contract and build identities), `src/wire.rs` (framing). It runs as `joinbud lsp --stdio`.
- Reason: one native binary to distribute and select (`joinbud`), and the CLI already owns `check`, `routes` and `doctor --editor`. The separation LSP-02 asks for (shared code, separate mutable state) holds at the module level. Splitting the modules into a crate later does not change the protocol.
- Protocol: LSP 3.17 subset, `Content-Length` JSON-RPC on stdio, stdout for protocol, stderr for logs. UTF-16 positions by default, converted against the same text revision.
- Four generations tracked separately: document revision, analysis generation, generated-contract generation, runtime/build generation. Until `.joinbud/routes.ts` matches saved routes, route completion is withheld and `JB-CONTRACT-PENDING` is reported.
- Rule codes shared with the compiler and `joinbud check`: `JB-ROUTE-001`, `JB-ROUTE-002`, `JB-DI-001`, `JB-DI-002`, `JB-DI-003`, `JB-DI-004`, `JB-DI-005` (an explicit service or token that is injected but never provided, computed over the whole project graph), `JB-DI-006` (services whose factories always inject each other, same graph), `JB-REACT-001`.

## Alternatives considered

- Separate `joinbud-lsp` crate and binary (PRD proposal): deferred; adds a second executable to package and version with no behavioral gain yet.
- `tower-lsp` or similar framework: adds an async runtime for a single-reader design.
- TypeScript language-service plugin: different mechanism, cannot run the Rust analyzer, and LSP-03 keeps TS ownership with the host.

## Consequences

`cargo test -p joinbud-cli` covers both CLI and LSP. The saved-contract check runs at most once per request; it runs the saved routes check per request in a route file; measured below 1 ms on the fixture, so it is not cached until ADR-20 budgets show a need.

## Evidence

- `bun run test:lsp` (`cargo test --locked -p joinbud-cli`, black-box sessions in `crates/joinbud-cli/tests/session.rs`): CLI/LSP parity, UTF-16, overlay ordering, cancellation, stale actions, closed-stderr exit.
