# Editor diagnostics

In a native app, [`joinbud lsp --stdio`](../cli/lsp.md) reports the same errors as [`joinbud analyze`](../cli/analyze.md#native-target), as you type. It reads unsaved editor contents, so an error disappears when you fix it, before you save.

For native code it provides diagnostics only. There is no native hover, completion or go-to-definition; keep the TypeScript language server running alongside it for those.

## Start it

```sh
joinbud lsp --stdio
```

The server speaks the Language Server Protocol over standard input and output. It reads the entry and the optional `nativeModule` from the `joinbud` field of `package.json`, as the other commands do; see [Targets](../cli/index.md#targets).

## Configure an editor

Any editor with a generic LSP client can run it. Point the client at `joinbud lsp --stdio`, with the app root as the working directory, for `typescript`, `typescriptreact`, `javascript`, `javascriptreact` and `css` files.

The JoinBud extensions for VS Code and Zed described in [Editors](../editors/index.md) start `joinbud lsp --stdio`, so in a native app they show these diagnostics too.

## What it reports

Each diagnostic has the code, message and position that [`joinbud analyze --json`](../cli/analyze.md#native-target) prints. Diagnostics are published for open files and for other project files that have errors, and are cleared when the errors are gone.

The server analyzes the whole app on each change and drops results that an edit has made stale, so what you see always belongs to the current text.
