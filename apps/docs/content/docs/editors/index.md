# Editors

The Joinbud language server adds framework-aware diagnostics, completions and route refactors to TypeScript and TSX files in VS Code, Zed and any editor with a Language Server Protocol client. It runs next to your editor's TypeScript server and formatter rather than replacing them: TypeScript keeps ordinary completion, type errors and rename, and Biome or your formatter keeps formatting. Joinbud adds what only the framework knows.

## Choose your editor

| Editor                                   | How to install                                                                | Guide                                                          |
| ---------------------------------------- | ----------------------------------------------------------------------------- | -------------------------------------------------------------- |
| VS Code                                  | Search **Joinbud** in the Extensions view, from the Visual Studio Marketplace | [VS Code](vscode.md)                                           |
| VSCodium, Cursor and other VS Code forks | Search **Joinbud** in the Extensions view, from Open VSX                      | [VS Code](vscode.md#vscodium-cursor-and-other-vs-code-editors) |
| Zed                                      | Install the extension from the Joinbud repository as a dev extension          | [Zed](zed.md)                                                  |
| Neovim, Helix, Emacs and others          | Point your LSP client at `joinbud lsp --stdio`                                | [Other editors](#other-editors)                                |

Every editor needs the `joinbud` CLI, because the extensions start the language server from it and never download one themselves. [Install the CLI](../installation.md#install-the-cli) first, then the extension.

## How the pieces fit

```layers How an editor gets its answers
# Your editor | Shows both sets of answers side by side
- [VS Code](vscode.md): An extension, also for VSCodium, Cursor and other forks
- [Zed](zed.md): A dev extension from the Joinbud repository
- [Any other editor](#other-editors): Its own language server client, pointed at joinbud lsp --stdio
# Language servers | They run next to each other
- TypeScript server: Types, ordinary completion and rename
- [joinbud lsp](../cli/lsp.md): Routes, services, compiled components and Rust exports
# * Joinbud's Rust analysis | Built into the joinbud command. Check reports the same findings, except those about Rust
- [Routes](../routing/index.md): IDs, paths, outlets and parameters, from the route declarations
- [Services](../dependency-injection/index.md): What is provided, what is injected, and what is missing
- [Compiled components](../compiler.md#compiled-components): What 'use joinbud' does not support
- [Rust compute](../compute.md#in-the-editor): Functions that cannot be exported, and bindings that are out of date
```

The extension is a thin client. Updating the CLI updates the analysis, so keep the extension and the CLI on the same release, which [`joinbud doctor`](../cli/doctor.md#editors) checks, and restart the language server after updating the CLI.

## Features

- **Diagnostics** with stable rule codes, the same ones `joinbud check` and the build report:
  - unknown route IDs in links and navigation
  - `JB-DI-001`: self-only lookup options combined with ancestor lookup
  - `JB-DI-002`: a provider that specifies none, or more than one, of `useValue`, `useFactory` and `useExisting`
  - `JB-DI-003`: a second single provider for the same key in one `createInjector` list, without `override(...)`
  - `JB-DI-004`: a single provider for a multi token, a multi provider for a single key, or an `override(...)` of a multi contribution
  - `JB-DI-005`: an explicit service or token that is injected but never provided anywhere in the app; see [Providers](../dependency-injection/providers.md#keys-that-are-never-provided)
  - `JB-DI-006`: services whose factories inject each other on every call, so resolving any of them always fails
  - `JB-REACT-001`: unsupported code in a compiled `'use joinbud'` component
- **Completion** of route IDs and outlet names in `href`, `navigate` and `outletHref` calls on a recognized matcher or navigation.
- **Hover** on a route ID shows the route's path, outlet, path parameters, query keys and TSDoc comment.
- **Go to definition and find references** for route IDs, including routes declared in lazily loaded files.
- **Route ID refactoring.** On a static route ID, open **Code Actions** to preview a rename to a hyphenated ID, with the number of affected sites. Open the affected files first; the server checks every file's version before it applies the edit.

The server analyzes unsaved edits as you type. Generated TypeScript types in `.joinbud/routes.ts` update only when you save and the route contract is regenerated, by `joinbud dev`, `joinbud check` or `joinbud routes generate`.

The server starts for workspace folders whose `package.json` depends on an `@joinbud/*` package.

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

For working on the extensions themselves, see the [development install guide](../../../../../docs/development.md#editors).
