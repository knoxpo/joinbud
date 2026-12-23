# Zed

Install the Joinbud extension for Zed from the Joinbud repository as a dev extension, which registers the Joinbud language server for TypeScript and TSX next to Zed's own TypeScript support. The extension is not in Zed's extension gallery yet; until it is, a dev extension is how you install it.

## Before you start

- **Zed**, any recent version.
- **The `joinbud` CLI on your `PATH`.** The extension runs the `joinbud` it finds on the `PATH` of your project and never downloads a binary. Install it first, with your package manager or the install script; see [Install the CLI](../installation.md#install-the-cli).
- **Rust installed through [rustup](https://rustup.rs).** Zed compiles dev extensions to WebAssembly on your machine, and it needs rustup to fetch the `wasm32-wasip2` target. A Rust installed by Homebrew or a system package manager is not enough.

## Install the dev extension

1. Get the Joinbud source. The extension lives in `editors/zed`:

```sh
git clone https://github.com/knoxpo/joinbud.git
```

2. In Zed, open the command palette (`Cmd+Shift+P` on macOS, `Ctrl+Shift+P` on Linux and Windows) and run **zed: install dev extension**.
3. Choose the `editors/zed` folder inside the clone.

Zed builds the extension and lists it as **Joinbud** under **zed: extensions**, marked as a dev extension. To match the CLI you installed, check out that release's tag first, for example `git checkout v0.1.0`.

## Update

Zed does not update dev extensions on its own. Pull the new release into your clone, then open **zed: extensions**, find **Joinbud** and choose **Rebuild**:

```sh
cd joinbud
git fetch --tags
git checkout v0.1.0
```

After you update the CLI, run **editor: restart language server** so Zed starts the new version.

## Install a development build

To work on the extension and the language server together, use the development install from the same clone. It builds the native CLI and puts it on your `PATH`, and with `--zed` it checks that the extension compiles:

```sh
bun install
bun run dev:install --zed
```

Then install `editors/zed` as above. Zed only runs the `joinbud` on `PATH`, so with the development shell hook active it runs your local build. After a native rebuild, run **editor: restart language server**. See the [development install guide](../../../../../docs/development.md#editors).

## Check that it works

[`joinbud doctor`](../cli/doctor.md#editors) shows whether the extension is installed and matches your CLI. Then try it:

1. Open a folder whose `package.json` depends on an `@joinbud/*` package.
2. Open a `.ts` or `.tsx` file.
3. Run **dev: open language server logs** and pick **joinbud** to see the server's output.

Try it on a route link: type `matcher.href('` and the route IDs appear as completions.

## How the extension picks the CLI

The extension always runs `joinbud lsp --stdio` from the `PATH` of the project's worktree, with fixed arguments and no extra environment. It ignores `lsp.joinbud.binary.path` on purpose, so a project you clone cannot make Zed run a different executable. If Zed does not find `joinbud`, start Zed from a shell where `which joinbud` succeeds.

## Uninstall

Open **zed: extensions**, find **Joinbud** and choose **Uninstall**.

If something doesn't work, see [Troubleshooting](index.md#troubleshooting).
