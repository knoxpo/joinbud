# Contributing

## Prerequisites

- Bun 1.4.5 (`packageManager` in `package.json`).
- Rust 1.100.1 with rustfmt and Clippy, selected by `rust-toolchain.toml`. If `.tools/cargo` exists, the task runner uses that project-local install instead of the one on `PATH` (`scripts/native-env.ts`).
- Google Chrome or Chromium for browser tests. Set `CHROME_PATH` if it is not in a standard location.
- Node 24 on `PATH` for the Node half of `bun run test:streaming`.

Install with `bun install --frozen-lockfile`. Check that both lockfiles reproduce with `bun run verify:install`.

## Commands

All commands run from the repository root. Most go through `scripts/tasks.ts`, which stops at the first failing child and returns its exit code.

| Command                                                                                                                            | What it does                                                                                 |
| ---------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `bun run build`                                                                                                                    | Build packages, the Cargo workspace, and the baseline, ownership and invoice apps            |
| `bun run build:packages`                                                                                                           | Build every `packages/*` workspace                                                           |
| `bun run test`                                                                                                                     | `cargo test --workspace` and `bun test` over packages, two apps and `tests/`                 |
| `bun run typecheck`                                                                                                                | `tsc` for the workspace and `apps/docs`                                                      |
| `bun run lint`                                                                                                                     | Biome lint with warnings as errors; Clippy with `-D warnings`                                |
| `bun run format`                                                                                                                   | Biome format and `cargo fmt` (writes files)                                                  |
| `bun run format:check`                                                                                                             | Same checks without writing                                                                  |
| `bun run examples:check`                                                                                                           | Type-check and run `apps/docs/examples/*`                                                    |
| `bun run docs:check`                                                                                                               | rustdoc, doctests, then the docs app check (see [code documentation](CODE_DOCUMENTATION.md)) |
| `bun run docs:dev`, `docs:generate`, `docs:build`                                                                                  | Docs app preview, API generation, production build                                           |
| `bun run quality`                                                                                                                  | The full gate described below                                                                |
| `bun run routes:generate`, `routes:check`                                                                                          | Generate or verify `.joinbud/routes.ts` for every app with `joinbud.routes.json`             |
| `bun run verify:phase`                                                                                                             | `build` then `analyze` (phase boundary audit)                                                |
| `bun run analyze`                                                                                                                  | Inspect built assets and the Cargo tree for forbidden paths                                  |
| `bun run test:browser`, `test:react`, `test:forms`, `test:routing` (alias `test:router`), `test:streaming`, `test:rsc`, `test:ssr` | Browser and server fixtures                                                                  |
| `bun run test:cli`                                                                                                                 | Scaffolded consumer: install, build, preview, packaging and HMR                              |
| `bun run test:lsp`                                                                                                                 | `cargo test -p joinbud-cli`, including black-box LSP sessions                                |
| `bun run build:editor-adapters`                                                                                                    | Build and audit the Zed adapter (PH-04)                                                      |
| `bun run test:editors`                                                                                                             | `test:lsp`, `build:editor-adapters` and the VS Code host test                                |
| `bun run test:editor:vscode`, `test:editor:zed`                                                                                    | Real editor host tests                                                                       |
| `bun run bench`, `bench:signals`, `bench:sizes`, `bench:editor`                                                                    | Benchmarks; results are recorded, not asserted, except size budgets                          |
| `bun run dev`                                                                                                                      | Baseline app dev server                                                                      |

## Quality gate

`bun run quality` runs, in order: `prepush` (`format:check`, `biome ci --error-on-warnings .`, `lint`), `typecheck`, `test`, `bun benchmarks/records.ts` (archived dataset checksums), `examples:check` and `docs:check`. It must pass without modifying tracked files.

`bun install` points Git at `.githooks`, whose pre-push hook runs `bun scripts/tasks.ts prepush` (format and lint), then builds the docs site and runs its Chrome navigation and search test. Bypass it once with `git push --no-verify`.

CI (`.github/workflows/ci.yml`) runs on every pull request, and a newer push cancels the older run. `framework` (Ubuntu 24.04) runs a frozen install, `build`, `quality`, `analyze`, `routes:generate` and `routes:check`, the browser and server fixtures and `bench:sizes`. `cli` (Ubuntu 24.04) runs `build`, `build:native-tools` and `test:cli`. Both fail if the working tree changed. `native` (macOS on Apple silicon) runs when native code or the packages it uses change: `test:native`, `verify:native`, the Stage 3 pack verified in desktop and headless consumers, and the Rust host tests. `platforms-windows` and `platforms-macos` run the compute checks on Windows and on Intel macOS (Safari, Binaryen, VS Code) when compiler, compute or editor code changes, on `main`, weekly and on demand. The headless server on Linux x64 is verified in the release workflow.

CI runs neither `quality` (typecheck, unit tests, examples, docs) nor the docs browser test nor `build:editor-adapters`; run `bun run quality` locally before opening a pull request, plus the commands for the area you touched. A change to routes also needs `bun run routes:check`; a change to editor code needs `bun run test:lsp` and, when the adapter changes, `bun run build:editor-adapters`.

## Branches

- `main`: the last accepted phase plus reviewed fixes.
- `phase/1-foundation`: Phase 1 integration. Work branches (`feat/p1-...`, review branches such as `phase/1-review-fixes`) merge into it.
- `phase/1-foundation` merges to `main` only after the Phase 1 release gates in PRD §20.5 pass and review is complete.
- `phase/2-rust-compute` and `phase/3-go-compute` branch from the accepted parent phase.
- Benchmark tags (`bench/p0-react-baseline`, `bench/p1-foundation`, ...) are immutable. Never move them.

## Editor test prerequisites

Build the native CLI first: `cargo build --locked -p joinbud-cli`.

VS Code (`bun run test:editor:vscode`, `scripts/vscode-test.ts`):

- `VSCODE_CLI` points at the VS Code command-line executable. Default: `.tools/editors/Visual Studio Code.app/Contents/Resources/app/bin/code`.
- The test uses `.tools/editors/vscode-profile` and `.tools/editors/vscode-extensions`. Install the Biome extension into that extensions directory.
- Output: `test-results/vscode-host.json`.

Zed (`bun run test:editor:zed`, `scripts/zed-test.ts`; details in [Zed verification](zed-verification.md)):

- A prepared profile at `.tools/editors/zed-profile` with the Biome extension and vtsls.
- Optional `ZED_BINARY`, `ZED_TEST_NODE` and `JOINBUD_CLI` select local executables.
- `--interactive` runs the manual completion, edit and format sequence.
- Building the adapter needs the `wasm32-wasip2` target, which `editors/zed/rust-toolchain.toml` requests. The root toolchain does not.

## Decisions and documentation

Behavior changes update the matching ADR in [decisions](decisions/README.md) and the topic guide in `docs/` in the same change. Public API changes need TSDoc and a checked example; see [code documentation](CODE_DOCUMENTATION.md).
