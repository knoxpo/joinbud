# Editor diagnostics

`joinbud-native lsp` is a language server that reports the same errors as `joinbud-native analyze`, as you type. It reads unsaved editor contents, so an error disappears when you fix it, before you save.

It provides diagnostics only. There is no hover, completion or go-to-definition; keep the TypeScript language server running alongside it for those.

## Start it

```sh
joinbud-native lsp src/App.tsx
joinbud-native lsp src/App.tsx --native src/subtotal.ts
```

The server speaks the Language Server Protocol over standard input and output. It takes the same entry and `--native` arguments as the other commands and must be started in the application root.

## Configure an editor

Any editor with a generic LSP client can run it. Point the client at the local command, with the app root as the working directory, for `typescript`, `typescriptreact`, `javascript`, `javascriptreact` and `css` files.

The JoinBud editor extensions for VS Code and Zed described in [Editors](../editors/index.md) serve the web framework and do not start this server.

## What it reports

Each diagnostic has the code, message and position that [`analyze --json`](cli.md#analyze) prints. Diagnostics are published for open files and for other project files that have errors, and are cleared when the errors are gone.

The server analyzes the whole app on each change and drops results that an edit has made stale, so what you see always belongs to the current text.
