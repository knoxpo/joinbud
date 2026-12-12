# Joinbud

Joinbud is a React and TypeScript foundation with native Rust build tooling. Implementation is on the Phase 1 branch. The [roadmap](ROADMAP.md) records the design sources, iteration dependencies and phase acceptance criteria.

## Developer workspace

Use Bun 1.4.5 and Rust 1.100.1 with rustfmt and Clippy. The Rust toolchain file selects the pinned version for rustup users. Root tasks also recognize a project-local installation under `.tools/cargo` and `.tools/rustup`.

```sh
bun install --frozen-lockfile --ignore-scripts
bun run build
bun run dev
```

Open the localhost address Vite prints to interact with the local-state and external-store counters. To start the API reference on its own development server, run `bun run docs:dev`. After changing a documented export or example, run `bun run docs:generate` and review the API inventory diff.

## Verification

| Command                | What it exercises                                                                                                  |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `bun run quality`      | Nonmutating format, Biome and Clippy, TypeScript, Rust and Bun tests, runnable examples, rustdoc and the docs host |
| `bun run test:ssr`     | Request-specific React HTML and invalid initial input                                                              |
| `bun run test:browser` | Production rendering, hydration and independent updates in Chrome                                                  |
| `bun run verify:phase` | Build and inspect the application output and phase dependencies                                                    |
| `bun run bench`        | Collect local React baseline measurements                                                                          |
| `bun run format`       | Apply the project's web and Rust source formatting                                                                 |

The private docs app uses Fumadocs with React Router and Vite. The first-party application router, RSC fixture and editor integrations have their own release gates in the roadmap.

See the [milestone record](docs/status.md) for test results and the local and GitHub checkpoint revisions.
