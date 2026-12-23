# Development install

A development install puts `joinbud` on your shell `PATH` and points it at this checkout's build output. After that, every rebuild is live: the shell, applications created with `joinbud create --link`, and both editor extensions run the new build without re-linking or copying anything.

## Requirements

- [Bun](https://bun.sh) 1.4.5.
- Rust 1.100.1. A project-local toolchain in `.tools/cargo` is used automatically when present; otherwise `cargo` from your `PATH` is used (`rust-toolchain.toml` pins the version).
- Node.js is **not** required. The CLI runs TypeScript and Vite through Bun.

## Install

```sh
bun install
bun run dev:install --shell zsh
exec zsh
joinbud --version
```

`joinbud --version` prints the crate version, the git revision the binary was built from (with `-dirty` for uncommitted changes) and the build profile, for example `joinbud 0.1.0 (analyzer 1, 3f2a9c1b7d4e-dirty debug)`. A changed revision after a rebuild confirms the shell picked up the new binary.

The install:

1. Builds the native workspace (`cargo build --workspace`; add `--release` for optimized binaries) and the framework packages.
2. Writes shims to `~/.joinbud-dev/bin` (set `JOINBUD_DEV_HOME` to move it):
   - `joinbud` and `joinbud-compiler` run `target/<profile>/…` in this checkout and export `JOINBUD_COMPILER` and `JOINBUD_DEV_ROOT`.
   - `joinbud-cargo` runs Cargo with the project toolchain.
3. Writes `~/.joinbud-dev/env.sh`, which prepends the shim directory to `PATH` and defines `jb-build`, `jb-watch` and `jb-status`.
4. Registers every package in `packages/*` and `packages/gate/*` with `bun link`.
5. With `--shell zsh` or `--shell bash`, adds one marked block to `~/.zshrc` (respecting `ZDOTDIR`) or `~/.bashrc` that sources `env.sh`. Without it, the command prints the line to add yourself. Running the install again never duplicates the block.

## Everyday loop

| Command                            | What it does                                                                                           |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `jb-build` / `bun run dev:build`   | Incremental native build plus package build. `--native` or `--packages` limits it to one side.         |
| `jb-watch` / `bun run dev:watch`   | Rebuilds when `crates/**` or package sources change and prints the new build stamp.                    |
| `jb-status` / `bun run dev:status` | Shows where `joinbud` resolves, the running build stamp, binary ages, the shell hook and editor state. |

## Applications against the live packages

```sh
joinbud create my-app        # links @joinbud/* to this checkout inside a dev install
cd my-app && bun install && joinbud dev
```

Inside a dev install, `create` writes `link:@joinbud/<name>` dependencies, so `bun install` symlinks the application to the packages of this checkout and package rebuilds show up immediately. Outside a dev install, `create` depends on the published `@joinbud/*` packages that match the CLI version. `--packages DIR` installs from packed tarballs, and `--link` forces linked packages.

## Editors

Both extensions start `joinbud lsp --stdio` from `PATH`, so they run the dev build once the shell hook is active. After a native rebuild, restart the server: **Joinbud: Restart Language Server** in VS Code, or **editor: restart language server** in Zed.

### VS Code

```sh
bun run dev:install --skip-build --vscode
```

This bundles the extension with its language client into a development `.vsix` (`bun run package:vscode --dev`) and installs it with the `code` command. If `code` is not on `PATH`, the command prints the `.vsix` path to install through **Extensions: Install from VSIX…**. VS Code must be started from a shell that has the hook, or be able to read your login shell environment, for it to find `joinbud`. Otherwise set `joinbud.serverPath` to `~/.joinbud-dev/bin/joinbud`.

### Zed

```sh
bun run dev:install --skip-build --zed
```

This builds the Zed component for `wasm32-wasip2` to check it compiles. Zed has no command line for dev extensions, so once run **zed: install dev extension** and choose `editors/zed`. Zed rebuilds the component itself when you reinstall it. The extension only ever runs the `joinbud` on `PATH`, so with the shell hook active it runs the dev build.

## Uninstall

```sh
bun run dev:uninstall
```

Removes the shell block, the `~/.joinbud-dev` directory and the `bun link` registrations. Build output in `target/` and editor extensions are left in place.

## Troubleshooting

- **`joinbud: no build at target/debug/joinbud`.** The shim found no binary. Run `jb-build`.
- **The shell still runs an old binary.** Run `jb-status`, then check that `which joinbud` points at `~/.joinbud-dev/bin` and that nothing earlier on `PATH` (an npm or curl install) shadows it.
- **`env: node: No such file or directory`.** You are running an older CLI. Rebuild: current builds run `tsc` and Vite through Bun.
- **The editor does not start Joinbud.** Run `joinbud doctor --editor`, then restart the editor from a shell with the hook loaded.
