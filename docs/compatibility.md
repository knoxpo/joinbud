# Iteration 1.0 compatibility record

The initial development host is an Apple M1 Max running macOS on arm64. The checked-in manifests and lockfiles are authoritative for this checkout. The first verified browser is the locally installed Google Chrome 159.0.8154.59. The benchmark record retains the browser version for each run.

| Component           | Pin                                                                | Publisher evidence                                                                                                                               |
| ------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Bun                 | 1.4.5                                                              | [Bun releases](https://github.com/oven-sh/bun/releases/tag/bun-v1.4.5)                                                                           |
| Native Rust         | 1.100.1, minimal profile plus rustfmt and Clippy                   | [Rust release notes](https://doc.rust-lang.org/releases.html#version-11001-2026-11-27)                                                           |
| React and React DOM | 19.3.1                                                             | [React metadata](https://registry.npmjs.org/react/19.3.1) and [React DOM metadata](https://registry.npmjs.org/react-dom/19.3.1)                  |
| Vite                | 8.4.2                                                              | [Vite package metadata](https://registry.npmjs.org/vite/8.4.2)                                                                                   |
| TypeScript          | 7.0.2 for checks and emit, 6.0.3 JS API for declaration inspection | [Compiler metadata](https://registry.npmjs.org/typescript/7.0.2) and [API version](https://registry.npmjs.org/typescript/6.0.3)                  |
| Biome               | 2.6.10                                                             | [Biome package metadata](https://registry.npmjs.org/@biomejs/biome/2.6.10)                                                                       |
| Docs host           | Fumadocs Core 16.20.4, React Router 8.5.4                          | [Fumadocs metadata](https://registry.npmjs.org/fumadocs-core/16.20.4) and [React Router metadata](https://registry.npmjs.org/react-router/8.5.4) |
| Browser driver      | Playwright Core 1.66.0                                             | [Playwright metadata](https://registry.npmjs.org/playwright-core/1.66.0)                                                                         |

The workspace runs Vite under Bun. The Node executable embedded in the desktop app rejected the Rolldown native binary under macOS library validation. The Bun entry point loaded the platform binding and built the fixture.

Native source builds use a 4-byte big-endian length followed by UTF-8 JSON over stdio. Each body is limited to 1 MiB. The JS host defaults to 32 concurrent requests and a 5-second timeout per protocol operation. Each source/environment pair has its own revision stream and results identify the active build generation. The baseline analyzer measures UTF-8 bytes and lines. Semantic analysis and transformations belong to later iterations.

Fumadocs TypeScript 5.5.2 generates interface property metadata during the docs build. This release uses the pinned TypeScript 7.0.2 native API. The build worker runs under Node because the synchronous API needs Node pipe handles. The browser receives the serialized property data. [Fumadocs TypeScript 5.5.2 metadata](https://registry.npmjs.org/fumadocs-typescript/5.5.2)

The independent React Server Components fixture uses React and react-dom 19.3.1, react-server-dom-webpack 19.3.1 and @vitejs/plugin-rsc 0.5.41 with Vite 8.4.2. The fixture builds the server component, SSR and browser environments and requests Flight data over HTTP. Bun Web Streams and the Node 24.22.3 pipeable renderer are exercised separately. [React Flight package](https://registry.npmjs.org/react-server-dom-webpack/19.3.1) · [Vite RSC host package](https://registry.npmjs.org/@vitejs/plugin-rsc/0.5.41)

The authored guides include the fourteen diagrams recovered from the v1.1 PRD, rendered into static SVGs with mermaid 12.4.1. The guide generator verifies source and image hashes and uses Bun's build-time Markdown renderer. The documentation browser receives static markup and images. [Mermaid package metadata](https://registry.npmjs.org/mermaid/12.4.1) · [Bun Markdown](https://bun.com/docs/runtime/markdown)
