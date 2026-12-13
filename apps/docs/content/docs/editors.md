# Editors

The Joinbud language server adds framework-aware features to TypeScript and TSX files. It runs next to your editor's TypeScript server and formatter rather than replacing them: TypeScript keeps ordinary completion, type errors and rename, and Biome or your formatter keeps formatting. Joinbud adds what only the framework knows.

## Features

- **Diagnostics** with stable rule codes, the same ones `joinbud check` and the build report:
  - unknown route IDs in links and navigation
  - `JB-DI-001`: self-only lookup options combined with ancestor lookup
  - `JB-DI-002`: a provider that specifies none, or more than one, of `useValue`, `useFactory` and `useExisting`
  - `JB-REACT-001`: unsupported code in a compiled `'use joinbud'` component
- **Completion** of route IDs and outlet names in `href`, `navigate` and `outletHref` calls on a recognized matcher or navigation.
- **Hover** on a route ID shows the route's path, outlet, path parameters, query keys and TSDoc comment.
- **Go to definition and find references** for route IDs, including routes declared in lazily loaded files.
- **Route ID refactoring.** On a static route ID, open **Code Actions** to preview a rename to a hyphenated ID, with the number of affected sites. Open the affected files first; the server checks every file's version before it applies the edit.

The server analyzes unsaved edits as you type. Generated TypeScript types in `.joinbud/routes.ts` update only when you save and the route contract is regenerated, by `joinbud dev`, `joinbud check` or `joinbud routes generate`.

The server starts for workspace folders whose `package.json` depends on an `@joinbud/*` package.

## VS Code

Install **Joinbud** (`joinbud.joinbud-editor`) from the Visual Studio Marketplace, or from Open VSX for VS Code–compatible editors. It needs VS Code 1.91 or later.

The extension runs `joinbud lsp --stdio`, so the CLI must be installed:

```sh
npm install -g @joinbud/cli
```

If VS Code does not see the same `PATH` as your shell, for example because it was started from the Dock, set the path explicitly:

| Setting              | Default   | Description                                                                                                                                                |
| -------------------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `joinbud.serverPath` | `joinbud` | Absolute path to the `joinbud` executable, or `joinbud` to use `PATH`. This is a machine setting, so set it in your user settings rather than a workspace. |

| Command                              | Description                                                      |
| ------------------------------------ | ---------------------------------------------------------------- |
| **Joinbud: Restart Language Server** | Restart every Joinbud client, for example after updating the CLI |

Each eligible workspace folder gets its own server. If the server crashes it restarts automatically up to three times; after that, fix the cause and run **Joinbud: Restart Language Server**. The extension does not run in untrusted workspaces.

## Zed

Install **Joinbud** from Zed's extension gallery (**zed: extensions**). The extension registers the Joinbud language server for TypeScript and TSX.

When it starts, the extension looks for `joinbud` on the `PATH` of the project's worktree:

- If it finds one, it uses it. A CLI you installed with npm, the install script or a development install always wins.
- Otherwise, it downloads the latest Joinbud release for your platform from GitHub Releases, keeps it in the extension's own directory and removes older downloaded versions. Prebuilt releases cover macOS (Apple silicon and Intel), Linux with glibc (x64 and arm64) and Windows x64.

After installing or updating the CLI, run **editor: restart language server**.

## Other editors

Any editor with a Language Server Protocol client can use Joinbud. Configure it to:

- run `joinbud lsp --stdio`
- attach to TypeScript and TypeScript React files
- use the folder containing your application's `package.json` as the workspace root

The server negotiates capabilities, workspace folders and position encoding during initialization, so no further configuration is needed. It writes protocol messages to standard output and logs to standard error.

## Troubleshooting

If the server does not start, run this in the application directory:

```sh
joinbud doctor --editor
```

It reports which project the server would select, where the CLI and compiler are, and whether the compiler handshake succeeds. Common causes:

- **`joinbud` is not on the editor's `PATH`.** Set `joinbud.serverPath` in VS Code, or start the editor from a shell where `which joinbud` succeeds.
- **The CLI and compiler do not match.** Keep `joinbud` and `joinbud-compiler` from the same release in the same directory, or point `JOINBUD_COMPILER` at the matching compiler.
- **The folder is not a Joinbud project.** The nearest `package.json` must list an `@joinbud/*` dependency.
- **Route completions are out of date.** Save the route file, then run `joinbud routes generate` or keep `joinbud dev` running.

For working on the extensions themselves, see the [development install guide](../../../../docs/development.md#editors).
