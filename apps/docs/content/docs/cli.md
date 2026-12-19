# CLI reference

The `joinbud` executable scaffolds applications, runs the development loop, checks and builds projects, packages production output and serves editor features. It is a native binary that works alongside a second executable, `joinbud-compiler`. See [Installation](installation.md).

Application commands run in the nearest directory, at or above the current one, that contains a `package.json`. They start Bun, TypeScript and Vite from the application's own `node_modules`, so install dependencies first with your package manager, for example `npm install` or `bun install`. Bun must be on your `PATH`; see [Requirements](installation.md#requirements).

## Commands

| Command                                                        | Purpose                                                        |
| -------------------------------------------------------------- | -------------------------------------------------------------- |
| `joinbud create <directory> [--link \| --packages DIR]`        | Create a new application                                       |
| `joinbud dev [--bundler vite\|bun] [args]`                     | Start the Vite or Bun development server                       |
| `joinbud check [--entry FILE]`                                 | Generate routes, check framework rules and run TypeScript      |
| `joinbud build [--bundler vite\|bun]`                          | Check, then build for production into `dist`                   |
| `joinbud preview [vite args]`                                  | Serve the production build                                     |
| `joinbud test`                                                 | Run the `test` script from `package.json`                      |
| `joinbud bench`                                                | Run the `bench` script from `package.json`                     |
| `joinbud analyze [--json]`                                     | Report production assets and compiler decisions                |
| `joinbud package --target bun [--out DIR]`                     | Stage a standalone Bun server for the production build         |
| `joinbud doctor [--editor]`                                    | Diagnose the local toolchain                                   |
| `joinbud compute check <crate>...`                             | Report Rust functions that cannot be bound, and stale bindings |
| `joinbud compute inspect <crate>... [--json]`                  | Print the bindings a Rust compute crate offers                 |
| `joinbud compute build <crate>... [--out <file>] [--optimize]` | Link every Rust export into one `.wasm`                        |
| `joinbud routes generate \| check`                             | Write or verify the saved route contract                       |
| `joinbud forms init`                                           | Create a shared Form UI entry and project stylesheet           |
| `joinbud forms add <kind> [--as NAME]`                         | Copy editable widget implementation and styles into the app    |
| `joinbud lsp --stdio`                                          | Run the language server                                        |
| `joinbud --version`                                            | Print version information                                      |
| `joinbud --help`                                               | Print a usage summary                                          |

## joinbud create

```sh
joinbud create my-app
```

Creates `my-app` with a counter application, a route file, a test, a benchmark script and Vite and TypeScript configuration. It also writes `AGENTS.md`, the [agent guide](agents.md) for coding agents that work in the project. See the [quick start](quick-start.md#project-layout) for the layout. The directory name must contain only letters, digits, dashes and underscores, and must not exist yet: `create` never modifies an existing directory. The project is written to a temporary sibling directory first and moved into place only when it is complete.

By default, the `@joinbud/*` dependencies use a `^` range matching the CLI version. Two flags change where packages come from:

| Flag             | Effect                                                                                                                   |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `--packages DIR` | Copy local package archives (`joinbud-<name>-<version>.tgz`) from `DIR` into `.joinbud/packages` and depend on them      |
| `--link`         | Depend on `link:@joinbud/<name>`, the packages registered by a [development install](installation.md#development-builds) |

Inside a development install, `create` links packages automatically.

## joinbud forms

Run these commands in a React application with `@joinbud/forms` installed.

```sh
joinbud forms init
joinbud forms add select
joinbud forms add select --as customer-picker
joinbud forms add custom --as date-range
```

The commands put widget source and styles under `src/form-ui/widgets` and manage registrations in `src/form-ui/registry.generated.ts`. Import from `src/form-ui/index.ts` to use the shared preset. An unnamed widget overrides its kind across the preset. A named widget is selected by its descriptor's `variant` setting. The custom starter includes a local value type and renderer to adapt.

The copied code belongs to the application. Repeating a generation command preserves edits to its files. See [Form UI](forms/form-ui.md) for bindings and array rows.

## joinbud dev

Starts Vite with the project's configuration. Every argument after `dev` is passed to Vite, for example `joinbud dev --port 4000 --host`. The process replaces itself with Vite on macOS and Linux, so `Ctrl+C` reaches Vite directly.

With `--bundler bun`, it starts Bun's development server on `index.html` instead, which loads the Joinbud plugin from `bunfig.toml`. Other arguments go to Bun, for example `joinbud dev --bundler bun --port=4000 --host=127.0.0.1`. Without the flag, `dev` and `build` use `joinbud.bundler` from `package.json` when it is set, and Vite otherwise. See [the Bun plugin](compiler.md#the-bun-plugin).

## joinbud check

Runs, in one pass:

1. Route generation, when `joinbud.routes.json` exists.
2. Framework checks over the modules reachable from the application entry. Findings print as `file:line:column CODE message`, for example `JB-DI-001`, using the same rules as the editor.
3. `tsc -p tsconfig.json --noEmit`.

Both the framework and TypeScript errors are reported even when the first one fails. The entry is taken from the `source`, `module` or `main` field of `package.json`, then the first existing file among `src/index.ts`, `src/main.tsx`, `src/index.tsx`, `src/main.ts`, `index.ts` and `index.tsx`. Pass `--entry FILE` with a package-relative path to choose another.

## joinbud build

Runs `joinbud check`, then `vite build` with a manifest into `dist`. After the build it verifies that the manifest has an entry, that every chunk reference resolves and that every listed asset exists inside `dist`. A failed check stops the build.

`joinbud build --bundler bun` runs the same check, then bundles with Bun through `@joinbud/bun` and verifies `dist/joinbud/manifest.json` the same way. `analyze`, `preview` and `package` work on either build.

## joinbud preview

Serves the verified `dist` output with `vite preview`, whichever bundler built it, so it needs `vite` installed. Run `joinbud build` first. Extra arguments go to Vite, such as `--port`.

## joinbud test and joinbud bench

Run the `test` or `bench` script from `package.json` with `bun run` and exit with its status. A new project defines `test` as `bun test tests` and `bench` as `bun scripts/bench.ts`. The command fails if the script is missing or is itself `joinbud test` or `joinbud bench`.

## joinbud analyze

Lists every file of the last production build with its size in bytes and why it is included, followed by the compiler's provider decisions from the build report and from the current sources. `--json` prints the same data as JSON, plus the sizes of the native executables. Run `joinbud build` first.

When the build has a compute manifest (`joinbud/compute-manifest.json`), the report ends with a **Compute** section: the target, one line for the module and one for the native executable if there is one (file, size, the start of its SHA-256, the Rust toolchain), then each linked function with the reason it was kept. `--json` has the whole manifest under `compute`; the key is `null` for a build without compute. Only the file is read; no Rust tool runs.

## joinbud package

```sh
joinbud package --target bun
joinbud package --target bun --out release/web
```

Copies the production build into a new directory (default `joinbud-bun`) with a `public/` folder, a `files.json` manifest and a `server.ts` for Bun. The destination must not exist and must be outside `dist`. Run it with:

```sh
cd joinbud-bun
bun server.ts
```

The server answers `GET` and `HEAD` for the listed files, serves `index.html` for other HTML requests so client-side routes work, and listens on `127.0.0.1:3000`. Set `HOST` and `PORT` to change that. `bun` is currently the only target.

## joinbud compute

For applications that use [Rust compute](compute.md). `check` and `inspect` compile nothing; `build` runs `cargo`.

`joinbud compute check <crate>...` reads each crate and prints one line per crate with its number of exported functions. Every item marked `#[export]` or `#[derive(ComputeType)]` that cannot cross the boundary is printed as `path:line:column: reason`, and so are generated bindings in `.joinbud/compute` that no longer match the crate. Any of these makes the command exit with status 1, so it can run in CI.

`joinbud compute inspect <crate>...` prints each binding: its id, its TypeScript name and types, and its error type. `--json` prints the whole contract.

`joinbud compute build <crate>... [--out <file>] [--optimize[=<wasm-opt>]]` links every exported function of the named crates into one WebAssembly module and prints the file's path and size, then one export id per line. It reads the module's own export list back and fails unless it is exactly those ids. `--optimize` runs Binaryen's `wasm-opt` on the module first, from the `PATH` or from the path given after `=`, and fails when it is missing. The default file is `.joinbud/compute/build/compute.wasm`; `--out` is relative to the current directory and its folder must exist. Use the module with `provideCompute` when you host it yourself, or in tests. It differs from `joinbud build`, which links only the functions the bundled application calls: this command does no liveness analysis, does not run `wasm-opt` and writes no manifest. It needs `cargo` and the `wasm32-unknown-unknown` target, and fails when no crate has an exported function.

## joinbud doctor

Run in an application package. `joinbud doctor` performs a handshake with the native compiler, prints the platform and compiler protocol, then runs `bun --version`, `tsc --version` and `vite --version` from the project, and checks that `tsconfig.json` exists. Any failure is reported with a non-zero exit status. In an application that depends on `@joinbud/compute` it ends with two informational lines saying whether `cargo` and the `wasm32-unknown-unknown` target are installed; their absence is not a failure.

`joinbud doctor --editor` looks for the nearest package that depends on `@joinbud/*`, checks the compiler handshake and prints JSON describing what an editor would use: the project root, the CLI and compiler paths, the protocol and analyzer versions, and the generations of the saved route contract and the last completed build. Use it when an editor extension does not start.

## joinbud routes

`joinbud routes generate` writes `.joinbud/routes.ts` from `joinbud.routes.json` in the current directory and prints the new revision. `joinbud routes check` fails if the saved file is missing or out of date. See [Route generation](compiler.md#route-generation).

## joinbud lsp

`joinbud lsp --stdio` starts the Joinbud language server, speaking the Language Server Protocol over standard input and output. Editors start it for you; see [Editors](editors/index.md).

## joinbud --version

```sh
$ joinbud --version
joinbud 0.1.0 (analyzer 1, 3f2a9c1b7d4e release)
```

The output lists the CLI version, the analyzer version, the source revision the binary was built from and the build profile. A revision ending in `-dirty` was built from uncommitted changes.

## Environment variables

| Variable                             | Read by             | Effect                                                                                                                                                                                                                |
| ------------------------------------ | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `JOINBUD_COMPILER`                   | CLI                 | Path to `joinbud-compiler`. Defaults to the file next to the `joinbud` executable. The CLI passes the resolved path to every Bun process it starts, and the bundler plugins read it when no `binary` option is given. |
| `JOINBUD_DEV_ROOT`                   | `joinbud create`    | Set by a development install; makes `create` link packages as with `--link`                                                                                                                                           |
| `HOST`, `PORT`                       | Packaged Bun server | Listening address, default `127.0.0.1` and `3000`                                                                                                                                                                     |
| `JOINBUD_VERSION`, `JOINBUD_INSTALL` | Install script      | Release to install and install prefix; see [Installation](installation.md)                                                                                                                                            |
