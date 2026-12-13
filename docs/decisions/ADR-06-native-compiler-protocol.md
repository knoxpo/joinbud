# ADR-06: Native compiler protocol, process lifecycle, cache hashes and plugin order

- Status: Accepted
- PRD: §23.2 item 6, D-03, D-14, §13
- Detail: [compatibility record](../compatibility.md), [compiler guide](../compiler.md)

## Context

The Rust compiler must serve Vite without entering browser bundles, handle concurrent files and environments, and reject stale results.

## Decision

- Transport: a persistent `joinbud-compiler` subprocess per host session. Each frame is a 4-byte big-endian length followed by UTF-8 JSON over stdio. Bodies are 1 to 1,048,576 bytes (`MAX_FRAME_BYTES` in `crates/joinbud-compiler/src/lib.rs`). stdout carries frames only; stderr carries logs.
- Envelope: protocol version 1, request ID, process session ID, per-source/environment revision, whole-build generation, method, environment, source ID, and content/options hashes (SHA-256 via `sha2`). Responses echo these so the host can drop stale results.
- JS host (`packages/compiler/src`, `@joinbud/compiler`, build-only): defaults to 32 concurrent requests and a 5-second timeout per operation; restarts the process after exit or timeout. Results are cached only for an exact environment and hash.
- Vite (`packages/vite/src`): the `joinbud` plugin and the development-only `joinbud-hot-descriptors` plugin both use `enforce: 'pre'`. Ordering against third-party plugins beyond that is not separately tested.

## Alternatives considered

- Node-API addon: D-14 keeps it as an optional later acceleration after testing; the subprocess is portable now.
- WASM compiler: forbidden in Phase 1 (D-05).
- One process per file: start-up cost per transform and no shared cache.
- LSP-style `Content-Length` text headers: fine for editors (ADR-18), but a fixed binary length prefix is simpler to bound.

## Consequences

Applications that use generated routes or marked components need the native binary at build time. Plain runtime use does not (`apps/compiled-routes/fallback.mjs`).

## Evidence

- `cargo test -p joinbud-compiler` (unit tests, framing doctest, `tests/inspect.rs`).
- `bun test packages/compiler` (`compiler.test.ts`): malformed frames, process exit, timeouts, limits, restart.
- `bun test tests/compiler-transform.test.ts`: stale revisions, exact-environment caching, import frontier beyond the concurrency limit.
