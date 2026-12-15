<p align="center"><img src="assets/logo.svg" alt="Joinbud" width="128" height="128" /></p>

# Joinbud

Joinbud is a React and TypeScript application foundation with native Rust tooling. It provides fine-grained signals, scoped dependency injection with explicit React ownership, recursive forms, cancellable resources, a typed first-party router, streaming SSR and a native compiler, CLI and language server.

> **Status:** pre-1.0. Phase 1 (React foundation and native tooling) is implemented and under review. APIs may change between minor versions. See the [roadmap](ROADMAP.md) and the [milestone record](docs/status.md). The first release, 0.1.0, is not published yet. Until it is, build from source with the [development install](docs/development.md).

## Install

```sh
npm install -g @joinbud/cli
```

Or, without Node.js, install the native CLI from GitHub Releases:

```sh
curl -fsSL https://github.com/knoxpo/joinbud/releases/latest/download/install.sh | sh
```

## Quick start

```sh
joinbud create my-app
cd my-app
bun install
joinbud dev
```

`joinbud check`, `joinbud build`, `joinbud test` and `joinbud package` cover the rest of the loop. `joinbud doctor` explains what is missing on a new machine.

## Packages

| Package                              | Purpose                                                                                  |
| ------------------------------------ | ---------------------------------------------------------------------------------------- |
| `@joinbud/signals`                   | Fine-grained reactive signals with dynamic dependency tracking and deterministic cleanup |
| `@joinbud/di`                        | Typed, scoped dependency injection with owner-bound lifetimes                            |
| `@joinbud/react`                     | React ownership for signals, scoped services and routed views                            |
| `@joinbud/forms`                     | Recursive signal-backed forms with schema validation                                     |
| `@joinbud/resource`                  | Cancellable async resources                                                              |
| `@joinbud/store`                     | Signal-backed stores                                                                     |
| `@joinbud/router`                    | Typed route model, matching, navigation and server data                                  |
| `@joinbud/ssr`                       | Per-request rendering, streaming and safe state transfer                                 |
| `@joinbud/http`                      | Standard Request/Response client with interceptors                                       |
| `@joinbud/interop`                   | Bridges to RxJS-style observables                                                        |
| `@joinbud/devtools`                  | Development-time inspection                                                              |
| `@joinbud/compiler`, `@joinbud/vite` | Native compiler host and Vite integration                                                |
| `@joinbud/bun`                       | Bun bundler integration with the same compiler features                                  |

## Editors

Install **Joinbud** from the VS Code Marketplace or Open VSX, or **Joinbud** from Zed's extension gallery. Both start `joinbud lsp --stdio` for diagnostics, completions and route refactors alongside your TypeScript server.

## Documentation

The [documentation site](https://knoxpo.github.io/joinbud/) covers installation, concepts, the CLI, editors and a generated API reference. Run it locally with `bun run docs:dev`.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). [`docs/development.md`](docs/development.md) sets up a live development install that puts this checkout's build on your `PATH` and in your editors.

## License

Licensed under either of

- Apache License, Version 2.0 ([LICENSE-APACHE](LICENSE-APACHE))
- MIT license ([LICENSE-MIT](LICENSE-MIT))

at your option. Unless you explicitly state otherwise, any contribution intentionally submitted for inclusion in the work by you, as defined in the Apache-2.0 license, shall be dual licensed as above, without any additional terms or conditions.
