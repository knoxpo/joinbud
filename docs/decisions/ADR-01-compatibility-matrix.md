# ADR-01: Version and host compatibility matrix

- Status: Accepted
- PRD: §23.2 item 1, D-15, WS-02, RSC-02
- Detail: [compatibility record](../compatibility.md)

## Context

The PRD leaves exact tool versions to iteration 1.0 and requires one named, pinned host for React Server Components (RSC). Support outside a tested host must stay unclaimed.

## Decision

- Pin the toolchain in checked-in manifests: Bun 1.4.5 (`packageManager` in `package.json`), Rust 1.100.1 (`rust-toolchain.toml`), React and React DOM 19.3.1, Vite 8.4.2, TypeScript 7.0.2 for checks and emit plus the 6.0.3 JS API for declaration inspection, Biome 2.6.10, Playwright Core 1.66.0, Fumadocs Core 16.20.4 with React Router 8.5.4 for the docs host only.
- One root `bun.lock` and one root `Cargo.lock`. The Zed adapter has its own `editors/zed/Cargo.lock` (see ADR-19).
- Vite runs under Bun. The Node executable on the development host rejected the Rolldown native binding.
- The RSC host is `@vitejs/plugin-rsc` 0.5.41 with `react-server-dom-webpack` 19.3.1 on Vite 8.4.2, exercised only in `apps/rsc`.
- Streaming is tested on Bun Web Streams and on Node 24.22.3 pipeable streams.
- The first verified platform is macOS arm64 with Google Chrome 159. One Ubuntu CI run is recorded in [status](../status.md). Other platforms are unclaimed.

## Alternatives considered

- Next.js as the RSC host. Rejected: it brings its own application router, which conflicts with D-20 (first-party routing, no third-party router fallback).
- Floating `latest` versions. Rejected by WS-02; CI must build from locked graphs.
- Running Vite under Node. Rejected on this host because of the native binding failure above.

## Consequences

RSC support is claimed for one host only. Adding a host or platform needs its own fixture run. Version bumps must update `docs/compatibility.md` and rerun the evidence below.

## Evidence

- `bun run verify:install` (`scripts/locked-install.ts`): frozen Bun and Cargo installs from both lockfiles.
- `bun run test:rsc` (`apps/rsc`): document and Flight requests in Chrome.
- `bun run test:streaming`: Bun and Node stream hosts.
