# Joinbud

Joinbud is a React and TypeScript foundation with native Rust build tooling. Implementation is on the Phase 1 branch. The [roadmap](ROADMAP.md) records the design sources, iteration dependencies and phase acceptance criteria.

## Developer workspace

Use Bun 1.4.5, Node 24.22.3 for the documentation worker and streaming host, and Rust 1.100.1 with rustfmt and Clippy. The Rust toolchain file selects the pinned version for rustup users. Root tasks also recognize a project-local installation under `.tools/cargo` and `.tools/rustup`.

```sh
bun install --frozen-lockfile --ignore-scripts
bun run build
bun run dev
```

Open the localhost address Vite prints to interact with the local-state and external-store counters. To start the API reference on its own development server, run `bun run docs:dev`. To try a route-owned recursive form with a named inspector, run `bun run --cwd apps/invoice dev`. Open the printed URL, edit a customer and try to open the invoice list before and after saving. After changing a documented export or example, run `bun run docs:generate` and review the API inventory diff.

## Verification

| Command                | What it exercises                                                                                                  |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `bun run quality`      | Nonmutating format, Biome and Clippy, TypeScript, Rust and Bun tests, runnable examples, rustdoc and the docs host |
| `bun run test:ssr`     | Request-specific React HTML and invalid initial input                                                              |
| `bun run test:browser` | Production rendering, hydration and independent updates in Chrome                                                  |
| `bun run verify:phase` | Build and inspect the application output and phase dependencies                                                    |
| `bun run bench`        | Collect local React baseline measurements                                                                          |
| `bun run format`       | Apply the project's web and Rust source formatting                                                                 |

Additional checks run through the application's real entry points.

| Command                                            | Evidence                                                                                  |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `bun run test:react` and `bun run test:forms`      | React ownership, recursive invoice controls, dirty exit and named outlet in Chrome        |
| `bun run test:routing`                             | History, data and document requests, guarded cancellation and initial transfer            |
| `bun run test:streaming` and `bun run test:rsc`    | Concurrent Bun/Node streams, delayed hydration and a separate production Flight host      |
| `bun run test:cli`                                 | Isolated local consumer install, native CLI, dev/build/preview and real hot edits         |
| `bun run test:editor:vscode`                       | Native stdio language server in a VS Code host with TypeScript and Biome                  |
| `bun run verify:install` and `bun run bench:sizes` | Offline frozen reinstall from a populated cache and incremental browser size measurements |

The private docs app uses Fumadocs with React Router and Vite. The first-party application router, RSC fixture and editor integrations have their own release gates in the roadmap.

See the [milestone record](docs/status.md) for test results and the local and GitHub checkpoint revisions.
