# Installation

Joinbud has two parts: the `joinbud` command line, a native executable that scaffolds, checks and builds applications and runs the language server, and the `@joinbud/*` packages your application imports. Install the CLI once per machine, then add packages per project.

0.1.0 is the first Joinbud release.

## Requirements

- [Bun](https://bun.sh). Applications created by `joinbud create` pin Bun 1.4.5 in their `packageManager` field. The CLI starts TypeScript, Vite, tests and scripts through the Bun executable on your `PATH`.
- Node.js is **not** required for the CLI's own work: `joinbud dev`, `check`, `build` and `test` all run through Bun. You only need Node.js 20 or later if you install the CLI through npm, because the npm launcher is a small Node script.
- A supported platform for the prebuilt CLI: macOS (Apple silicon and Intel), Linux with glibc (x64 and arm64) or Windows x64.

## Install the CLI with npm

```sh
npm install -g @joinbud/cli
joinbud --version
```

npm installs the prebuilt binary for your platform from an optional dependency named `@joinbud/cli-<platform>`, for example `@joinbud/cli-darwin-arm64`. The launcher runs that binary and points it at the native compiler (`joinbud-compiler`) shipped in the same package.

If the platform package is missing, for example because optional dependencies were skipped or your platform has no prebuilt build, `joinbud` exits with a message naming the package it expected. Install that package directly, or use the install script below.

## Install the CLI without Node.js

The install script downloads a release archive from GitHub Releases, verifies it against the release's `SHA256SUMS` file and installs both native executables:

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

The script supports macOS and Linux on arm64 and x86_64 and needs `curl` or `wget` plus `tar`. On Windows, download the `.zip` archive for your platform from the [releases page](https://github.com/knoxpo/joinbud/releases) and put `joinbud.exe` and `joinbud-compiler.exe` in the same directory on your `PATH`.

Keep `joinbud` and `joinbud-compiler` together. The CLI looks for the compiler next to its own executable unless `JOINBUD_COMPILER` names another path.

## Check the installation

```sh
joinbud --version
```

The output names the CLI version, the analyzer version, the source revision and the build profile:

```sh
joinbud 0.1.0 (analyzer 1, 3f2a9c1b7d4e release)
```

Inside an application, `joinbud doctor` checks the compiler handshake and the local Bun, TypeScript and Vite installations. See the [CLI reference](cli.md#joinbud-doctor).

## Add packages to a project

`joinbud create` writes a project with the core packages already listed. To add Joinbud to an existing project, or to add more packages, install them with Bun:

```sh
bun add @joinbud/signals @joinbud/di @joinbud/react
bun add @joinbud/forms @joinbud/resource @joinbud/router
bun add -d @joinbud/vite @joinbud/compiler
```

npm works the same way:

```sh
npm install @joinbud/signals @joinbud/react
```

Keep every `@joinbud/*` package on the same version as each other and as the CLI. `joinbud create` writes `^<cli version>` ranges for this reason.

The packages are independent. `@joinbud/signals` has no framework dependencies, so you can use it in any TypeScript project. The React adapters need React and React DOM 19.

## Build from source

To work on Joinbud itself, or to run an unreleased build, use the development install from a checkout. It builds the native workspace and the packages, puts a `joinbud` shim on your `PATH` and links the packages so new applications pick up every rebuild. It needs Bun and the pinned Rust toolchain. See the [development install guide](../../../../docs/development.md).

## Next steps

- Create your first application with the [quick start](quick-start.md).
- Install an [editor extension](editors.md) for Joinbud diagnostics and completions.
