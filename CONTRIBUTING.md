# Contributing to Joinbud

Thanks for helping. Joinbud is developed in phases described in the [roadmap](ROADMAP.md). Each phase has acceptance criteria and evidence recorded under `docs/` and `benchmarks/`.

## Set up

Use Bun 1.4.5, Rust 1.100.1 with rustfmt and Clippy (`rust-toolchain.toml` selects it for rustup users), and Node 24 for the documentation worker and the Node streaming host. Root tasks also recognize a project-local toolchain under `.tools/cargo` and `.tools/rustup`.

```sh
bun install --frozen-lockfile --ignore-scripts
bun run build
bun run dev:install --shell zsh   # optional: live `joinbud` on PATH and in your editors
```

[`docs/development.md`](docs/development.md) explains the development install, the watch loop and editor setup.

## Verify a change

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

Run `bun run quality` before opening a pull request. Pull requests run the `Foundation` workflow, which runs the same checks plus the browser suites. After changing a documented export or example, run `bun run docs:generate` and review the API inventory diff.

## Pull requests

- Keep changes focused, and explain what changed and how you verified it.
- Use [Conventional Commits](https://www.conventionalcommits.org) (`feat(router): …`, `fix(react): …`, `docs: …`).
- Add or update tests next to the code you change. Measured claims need an archived dataset under `benchmarks/` with its checksum in `benchmarks/checksums.json` (`bun benchmarks/records.ts`).
- Public APIs need TSDoc. The docs coverage check fails on undocumented exports.

## Releases

Maintainers cut releases as described in [`docs/releasing.md`](docs/releasing.md).

## License

By contributing, you agree that your contributions are dual licensed under MIT OR Apache-2.0, as described in the [README](README.md#license).
