# Installing the CLI

The `joinbud` command line is a native executable. Install it once per machine; each application then brings its own Bun, TypeScript and Vite through its dependencies.

## Install

::pm add -g @joinbud/cli

Or, without Node.js or a package manager:

```sh
curl -fsSL https://github.com/knoxpo/joinbud/releases/latest/download/install.sh | sh
```

Both install two executables side by side: `joinbud` and the native compiler, `joinbud-compiler`. The full options, including pinned versions, a custom prefix and development builds, are in [Installation](../installation.md#install-the-cli).

## Check it

```sh
joinbud --version
```

Then, inside an application, ask the CLI what is missing:

```sh
joinbud doctor
```

[`doctor`](doctor.md) shakes hands with the compiler, checks Bun, Rust, TypeScript, Vite and `tsconfig.json`, and prints a fix for each problem. Rust is required only when a project uses [compute](../compute.md) or is a native app. In a native app it also checks Node.js 24, Rust 1.100.1 and the platform graphics toolchain.

## Complete commands with Tab

Add this line to `~/.zshrc`. [Completion](completion.md) lists the lines for Bash, Fish and PowerShell.

```sh
eval "$(joinbud completion zsh)"
```

## Requirements

| For                                                  | You need                                                                        |
| ---------------------------------------------------- | ------------------------------------------------------------------------------- |
| `joinbud` itself                                     | macOS (Apple silicon or Intel), Linux with glibc, or Windows x64                |
| `create`, `dev`, `check`, `build`, `test` on the web | Bun 1.4 or later on your `PATH`                                                 |
| Any command with the native target                   | Node.js 24 and Rust 1.100.1; see [Installing Native](../native/installation.md) |
| [`joinbud gate`](../gate/cli.md)                     | Node.js 18.20 or later, or Bun, and `@joinbud/gate` in the project              |
| Editor features                                      | Nothing more: editors start [`joinbud lsp`](lsp.md) for you                     |

## Next

- [Concepts](concepts.md): how the CLI finds your app and what each command reads and writes.
- [Basic usage](basic-usage.md): one app from `create` to a deployable server.
