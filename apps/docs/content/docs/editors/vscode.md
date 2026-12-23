# VS Code

Install the Joinbud extension for VS Code from the Visual Studio Marketplace, from a release's `.vsix` file, or as a development build from a checkout. The extension adds Joinbud diagnostics, route completions and refactors to TypeScript and TSX files by starting the language server in the `joinbud` CLI.

## Before you start

- **VS Code 1.91 or later.**
- **The `joinbud` CLI on your `PATH`.** The extension runs `joinbud lsp --stdio` and never downloads the CLI. Install it first, with your package manager or the install script; see [Install the CLI](../installation.md#install-the-cli). Check it with:

```sh
joinbud --version
```

## Install from the Marketplace

1. Open the Extensions view: **View › Extensions**, or `Cmd+Shift+X` on macOS and `Ctrl+Shift+X` on Windows and Linux.
2. Search for **Joinbud**.
3. Pick the extension named **Joinbud** published by **joinbud**, with the identifier `joinbud.joinbud-editor`, and select **Install**.

You can also install it from Quick Open (`Cmd+P` or `Ctrl+P`):

```text
ext install joinbud.joinbud-editor
```

Or from a terminal, with VS Code's `code` command:

```sh
code --install-extension joinbud.joinbud-editor
```

The extension's page is [marketplace.visualstudio.com/items?itemName=joinbud.joinbud-editor](https://marketplace.visualstudio.com/items?itemName=joinbud.joinbud-editor). VS Code updates Marketplace extensions automatically.

## Install from a GitHub release

Every [GitHub release](https://github.com/knoxpo/joinbud/releases) attaches the extension as `joinbud-editor-<version>.vsix`. Use it to install a specific version, or on a machine without Marketplace access.

1. Download `joinbud-editor-<version>.vsix` from the release.
2. Install it from a terminal:

```sh
code --install-extension joinbud-editor-0.1.0.vsix
```

Or open the Extensions view, select the **…** menu at the top, choose **Install from VSIX…** and pick the file.

Extensions installed from a `.vsix` file do not update automatically. Install the next release's file the same way.

### VSCodium, Cursor and other VS Code editors

VSCodium, Cursor, Windsurf, Antigravity and other editors built on VS Code get the extension from the Open VSX registry. Search for **Joinbud** in the Extensions view, or use your editor's own command:

```sh
codium --install-extension joinbud.joinbud-editor
cursor --install-extension joinbud.joinbud-editor
antigravity-ide --install-extension joinbud.joinbud-editor
```

The `.vsix` file from a release works in these editors too.

## Install a development build

To try unreleased changes, build the extension from a Joinbud checkout. The development install builds the native CLI, puts it on your `PATH`, packages a development `.vsix` and installs it with `code`:

```sh
git clone https://github.com/knoxpo/joinbud.git
cd joinbud
bun install
bun run dev:install --vscode
```

If `code` is not on your `PATH`, the command prints the `.vsix` path to install with **Install from VSIX…**. After you rebuild the CLI, run **Joinbud: Restart Language Server**. See the [development install guide](../../../../../docs/development.md#editors).

## Check that it works

[`joinbud doctor`](../cli/doctor.md#editors) shows whether the extension is installed and matches your CLI. Then try it:

1. Open a folder whose `package.json` depends on an `@joinbud/*` package. A project made by `joinbud create` qualifies.
2. Open a `.ts` or `.tsx` file.
3. Open **View › Output** and pick **Joinbud (your folder name)** from the list. The server logs its start there.

Try it on a route link: type `matcher.href('` and the route IDs appear as completions.

The extension does not run in untrusted workspaces. If VS Code asks whether you trust the folder's authors, choose **Trust** to enable it.

## Settings and commands

If VS Code does not see the same `PATH` as your shell, for example because it was started from the Dock, set the path explicitly:

| Setting              | Default   | Description                                                                                                                                                                                                                                                                |
| -------------------- | --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `joinbud.serverPath` | `joinbud` | Absolute path to the `joinbud` executable, or `joinbud` to use `PATH`. This is a machine setting, so set it in your user settings rather than a workspace. The server is started outside the workspace folder, so a repository cannot supply its own `joinbud` executable. |

| Command                              | Description                                                      |
| ------------------------------------ | ---------------------------------------------------------------- |
| **Joinbud: Restart Language Server** | Restart every Joinbud client, for example after updating the CLI |

Each eligible workspace folder gets its own server. If the server crashes it restarts automatically up to three times; after that, fix the cause and run **Joinbud: Restart Language Server**.

## Uninstall

Open the Extensions view, select **Joinbud** and choose **Uninstall**, or run:

```sh
code --uninstall-extension joinbud.joinbud-editor
```

If something doesn't work, see [Troubleshooting](index.md#troubleshooting).
