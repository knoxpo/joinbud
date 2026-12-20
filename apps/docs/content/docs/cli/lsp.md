# joinbud lsp

Run the language server.

```sh
joinbud lsp --stdio
```

## Flags

| Flag      | Effect                                                            |
| --------- | ----------------------------------------------------------------- |
| `--stdio` | Speak the Language Server Protocol over standard input and output |

## Behaviour

Starts the Joinbud language server, which adds framework diagnostics, completions and route refactors to TypeScript and TSX files. Editors start it for you; see [Editors](../editors/index.md).

## Native target

In a native app, the server also reports the [native analysis](analyze.md#native-target) diagnostics as you type, using the entry and Rust module from `package.json`. It reads unsaved editor contents, so an error disappears when you fix it, before you save. See [Native editor diagnostics](../native/editor.md).

## Examples

```sh
joinbud lsp --stdio
```

## Exit status

The server runs until the editor stops it.
