# Installation

Joinbud has two parts: the `@joinbud/*` packages your application imports, and the `joinbud` command line, a native executable that scaffolds, checks and builds applications and runs the language server. Add packages per project with your package manager, and install the CLI once per machine.

```layers What gets installed, and where
# Once for each machine | The command line and your editor extension
- [joinbud](#install-the-cli): Creates, runs, checks and builds applications. Install it with npm, the script or an archive
- [joinbud-compiler](compiler.md): Comes with joinbud. The bundler plugins run it
- [Editor extension](editors/index.md): Optional. It starts the language server from joinbud
# * In each project, as dependencies | Install only what you import
- [Signals](signals/index.md): @joinbud/delta
- [Services](dependency-injection/index.md): @joinbud/di
- [React](react.md): @joinbud/react
- [Router](routing/index.md): @joinbud/router
- [Forms](forms/index.md): @joinbud/forms
- [Resources](resources/index.md): @joinbud/resource
- [Gate](gate/index.md): @joinbud/gate
# In each project, as development dependencies | Used by the build and not by the finished app
- [Vite plugin](vite.md): @joinbud/vite, or @joinbud/bun for Bun
- [Compiler client](compiler.md#the-compiler-host): @joinbud/compiler
```

0.1.0 is the first Joinbud release.

## Requirements

Joinbud is built for the JavaScript ecosystem as it is today: two runtimes and four package managers.

| You need                                          | Node.js                                    | Bun                                  |
| ------------------------------------------------- | ------------------------------------------ | ------------------------------------ |
| The `@joinbud/*` packages                         | 20 or later                                | 1.4 or later                         |
| Installing the CLI from npm                       | 20 or later; the launcher is a Node script | Also needs Node.js 20 on your `PATH` |
| `joinbud create`, `dev`, `check`, `build`, `test` | Not yet                                    | 1.4 or later                         |

- **Packages** are plain ES modules with no runtime-specific code. Install them with npm, pnpm, Yarn or Bun, and run them on Node.js or Bun, in the browser or on a server.
- **The CLI's application commands** start TypeScript, Vite and your tests through the Bun executable on your `PATH`, so they need Bun today, whichever package manager installed your dependencies. Running those tools on Node.js is planned.
- **React** 19 and React DOM 19 for the React adapters.
- **A prebuilt CLI** exists for macOS (Apple silicon and Intel), Linux with glibc (x64 and arm64) and Windows x64.

## Install the CLI

Install `@joinbud/cli` globally with your package manager:

::pm add -g @joinbud/cli

Then check that it is on your `PATH`:

```sh
joinbud --version
```

The package installs the prebuilt binary for your platform from an optional dependency named `@joinbud/cli-<platform>`, for example `@joinbud/cli-darwin-arm64`. A small launcher runs that binary and points it at the native compiler (`joinbud-compiler`) shipped in the same package.

- **Yarn 2 and later** have no global installs. Use another package manager for the CLI, or the install script below.
- **If the platform package is missing**, for example because optional dependencies were skipped, `joinbud` exits with a message naming the package it expected. Install that package directly, or use the install script.

## Install the CLI without a package manager

The install script downloads a release archive from GitHub Releases, verifies it against the release's `SHA256SUMS` file and installs both native executables. It needs neither Node.js nor a package manager:

```sh
curl -fsSL https://github.com/knoxpo/joinbud/releases/latest/download/install.sh | sh
```

By default the binaries go to `~/.joinbud/bin`. If that directory is not on your `PATH`, the script prints the line to add to your shell profile, for example:

```sh
echo 'export PATH="$HOME/.joinbud/bin:$PATH"' >> ~/.zshrc
```

The script reads two environment variables:

| Variable          | Default          | Effect                                                |
| ----------------- | ---------------- | ----------------------------------------------------- |
| `JOINBUD_VERSION` | latest release   | Install a specific release, for example `0.1.0`       |
| `JOINBUD_INSTALL` | `$HOME/.joinbud` | Install prefix; binaries go to `$JOINBUD_INSTALL/bin` |

```sh
curl -fsSL https://github.com/knoxpo/joinbud/releases/latest/download/install.sh \
  | JOINBUD_VERSION=0.1.0 JOINBUD_INSTALL="$HOME/.local" sh
```

The script supports macOS and Linux on arm64 and x86_64, and needs `curl` or `wget` plus `tar`.

### Download a release by hand

Every [GitHub release](https://github.com/knoxpo/joinbud/releases) lists one archive per platform, a `SHA256SUMS` file and the VS Code extension:

| File                                                 | Platform                                            |
| ---------------------------------------------------- | --------------------------------------------------- |
| `joinbud-<version>-aarch64-apple-darwin.tar.gz`      | macOS, Apple silicon                                |
| `joinbud-<version>-x86_64-apple-darwin.tar.gz`       | macOS, Intel                                        |
| `joinbud-<version>-aarch64-unknown-linux-gnu.tar.gz` | Linux, arm64 (glibc)                                |
| `joinbud-<version>-x86_64-unknown-linux-gnu.tar.gz`  | Linux, x64 (glibc)                                  |
| `joinbud-<version>-x86_64-pc-windows-msvc.zip`       | Windows, x64                                        |
| `joinbud-editor-<version>.vsix`                      | VS Code extension; see [VS Code](editors/vscode.md) |

Check the archive against `SHA256SUMS`, unpack it, and put `joinbud` and `joinbud-compiler` (`joinbud.exe` and `joinbud-compiler.exe` on Windows) in the same directory on your `PATH`.

Keep `joinbud` and `joinbud-compiler` together. The CLI looks for the compiler next to its own executable unless `JOINBUD_COMPILER` names another path.

## Check the installation

```sh
joinbud --version
```

The output names the CLI version, the analyzer version, the source revision and the build profile:

```sh
joinbud 0.1.0 (analyzer 1, 3f2a9c1b7d4e release)
```

`joinbud doctor` checks the compiler, Bun, Rust if you use it, and the TypeScript and Vite of your project, and prints a fix for each problem. See the [CLI reference](cli/doctor.md).

## Add packages to a project

`joinbud create` writes a project with the core packages already listed. To add Joinbud to an existing project, or to add more of it, use [`joinbud add`](cli/features.md). It installs with your package manager, includes the package for your framework and writes the first files:

```sh
joinbud add gate forms
```

You can also install the packages yourself:

::pm add @joinbud/delta @joinbud/di @joinbud/react

Forms, resources and the router are separate packages:

::pm add @joinbud/forms @joinbud/resource @joinbud/router

Feature flags are optional. `@joinbud/gate` has no dependencies and works with or without the other packages; its [installation page](gate/installation.md) lists the additions for frameworks and servers:

::pm add @joinbud/gate

The Vite plugin and the compiler are build tools, so add them as development dependencies:

::pm add -D @joinbud/vite @joinbud/compiler

Keep every `@joinbud/*` package on the same version as each other and as the CLI. `joinbud create` writes `^<cli version>` ranges for this reason.

The packages are independent. `@joinbud/delta` has no framework dependencies, so you can use it in any TypeScript project on Node.js or Bun. The React adapters need React and React DOM 19.

## Development builds

To work on Joinbud itself, or to try an unreleased build, use the development install from a checkout. It builds the native workspace and the packages, puts a `joinbud` shim on your `PATH` and links the packages so new applications pick up every rebuild. It needs Bun and the pinned Rust toolchain:

```sh
git clone https://github.com/knoxpo/joinbud.git
cd joinbud
bun install
bun run dev:install
```

See the [development install guide](../../../../docs/development.md) for options, the editor extensions and uninstalling.

## Next steps

- Create your first application with the [quick start](quick-start.md).
- Install the [editor extension](editors/index.md) for VS Code or Zed.
