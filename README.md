<p align="center"><img src="assets/logo.svg" alt="Joinbud" width="128" height="128" /></p>

# Joinbud

Joinbud is an application suite for TypeScript: the architecture large applications need, with native tooling written in Rust. It provides signals, scoped dependency injection, recursive forms, cancellable resources, a typed router, streaming SSR and a native compiler, CLI and language server. The core packages are framework-agnostic and run on Node.js 20+ and Bun; React is the first renderer they support.

> **Status:** pre-1.0. 0.1.0, the first release, completes Phase 1 (React foundation and native tooling). APIs may change between minor versions. See the [roadmap](ROADMAP.md), the [changelog](CHANGELOG.md) and the [milestone record](docs/status.md).

<p align="center">
  <a href="https://joinbud.knoxpo.com/docs/"><img src="assets/modules/framework.svg" alt="Framework" title="Framework" width="56" height="56" /></a>
  <a href="https://joinbud.knoxpo.com/docs/cli/"><img src="assets/modules/cli.svg" alt="CLI" title="CLI" width="56" height="56" /></a>
  <a href="https://joinbud.knoxpo.com/docs/native/"><img src="assets/modules/native.svg" alt="Native" title="Native" width="56" height="56" /></a>
  <a href="https://joinbud.knoxpo.com/docs/delta/"><img src="assets/modules/delta.svg" alt="Delta" title="Delta" width="56" height="56" /></a>
  <a href="https://joinbud.knoxpo.com/docs/gate/"><img src="assets/modules/gate.svg" alt="Gate" title="Gate" width="56" height="56" /></a>
  <a href="https://joinbud.knoxpo.com/docs/plugins/"><img src="assets/modules/plugins.svg" alt="Plugins" title="Plugins" width="56" height="56" /></a>
</p>

## Install

Install the CLI globally with your package manager (the launcher needs Node.js 20 or later):

```sh
npm install -g @joinbud/cli   # or: pnpm add -g @joinbud/cli, yarn global add @joinbud/cli, bun add -g @joinbud/cli
```

Or, without Node.js or a package manager, install the native CLI from GitHub Releases:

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

`joinbud check`, `joinbud build`, `joinbud test` and `joinbud package` cover the rest of the loop. `joinbud doctor` explains what is missing on a new machine. The other products have components of their own, such as `joinbud gate serve`, a self-hosted server to manage feature flags in the browser; `joinbud --help` lists them. The CLI's application commands run TypeScript, Vite and tests through Bun, so they need Bun 1.4 or later on your `PATH`.

To add Joinbud to an existing project, install the packages with npm, pnpm, Yarn or Bun, for example `npm install @joinbud/delta @joinbud/di @joinbud/react`.

## Packages

| Package                              | Purpose                                                                          |
| ------------------------------------ | -------------------------------------------------------------------------------- |
| `@joinbud/delta`                     | JoinBud Delta: signals, scopes and incremental collections the framework runs on |
| `@joinbud/di`                        | Typed, scoped dependency injection with owner-bound lifetimes                    |
| `@joinbud/react`                     | React ownership for signals, scoped services and routed views                    |
| `@joinbud/forms`                     | Recursive signal-backed forms with schema validation                             |
| `@joinbud/resource`                  | Cancellable async resources                                                      |
| `@joinbud/store`                     | Signal-backed stores                                                             |
| `@joinbud/router`                    | Typed route model, matching, navigation and server data                          |
| `@joinbud/ssr`                       | Per-request rendering, streaming and safe state transfer                         |
| `@joinbud/http`                      | Standard Request/Response client with interceptors                               |
| `@joinbud/interop`                   | Bridges to RxJS-style observables                                                |
| `@joinbud/devtools`                  | Development-time inspection                                                      |
| `@joinbud/compiler`, `@joinbud/vite` | Native compiler host and Vite integration                                        |
| `@joinbud/bun`                       | Bun bundler integration with the same compiler features                          |
| `@joinbud/compute`                   | Optional runtime for functions written in Rust: codecs, worker, native process   |
| `@joinbud/gate`                      | JoinBud Gate: typed feature flags and rollouts for any app, without dependencies |
| `@joinbud/gate-server`               | Decisions for a page, and an optional control plane with review and audit        |
| `@joinbud/gate-*`                    | Bindings for frameworks and OpenFeature, and an admin console                    |

## Editors

- **VS Code:** install **Joinbud** (`joinbud.joinbud-editor`) from the [Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=joinbud.joinbud-editor), or the `.vsix` from a [GitHub release](https://github.com/knoxpo/joinbud/releases) for VSCodium, Cursor and other compatible editors.
- **Zed:** install `editors/zed` as a dev extension until it is listed in Zed's extension gallery.

Both start `joinbud lsp --stdio` for diagnostics, completions and route refactors alongside your TypeScript server. See [Editors](https://joinbud.knoxpo.com/docs/editors).

## Documentation

The [documentation site](https://joinbud.knoxpo.com) covers installation, concepts, the CLI, editors and a generated API reference. Run it locally with `bun run docs:dev`.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). [`docs/development.md`](docs/development.md) sets up a live development install that puts this checkout's build on your `PATH` and in your editors.

## License

Licensed under either of

- Apache License, Version 2.0 ([LICENSE-APACHE](LICENSE-APACHE))
- MIT license ([LICENSE-MIT](LICENSE-MIT))

at your option. Unless you explicitly state otherwise, any contribution intentionally submitted for inclusion in the work by you, as defined in the Apache-2.0 license, shall be dual licensed as above, without any additional terms or conditions.
