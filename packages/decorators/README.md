# @joinbud/decorators

Decorators on plain functions, for any TypeScript project.

```ts
import { defineDecorator } from '@joinbud/decorators';

export const logged = defineDecorator('logged', (fn, ctx) => (...args) => {
  console.log(ctx.name, args);
  return fn(...args);
});
```

`@logged export function add() {}` needs a build plugin, which lowers it to
`__jbDecorate(function add() {}, [logged], meta)`. Read a function's decorators and metadata
with `decoratorsOf(fn)`.

| Tool                  | Setup                                                                                     |
| --------------------- | ----------------------------------------------------------------------------------------- |
| Vite                  | `import { decorators } from '@joinbud/decorators/vite'`, then `plugins: [decorators()]`   |
| `Bun.build`           | `import { decorators } from '@joinbud/decorators/bun'`, then `plugins: [decorators()]`    |
| `bun run`, `bun test` | `bunfig.toml`: `preload = ["@joinbud/decorators/bun/register"]`                           |
| Joinbud apps          | `joinbud({ decorators: true })` in `@joinbud/vite` or `@joinbud/bun`                      |
| Other bundlers        | `lower(file, code)` from `@joinbud/decorators/lower` returns `{ code, map, diagnostics }` |

Lowering runs in Rust. On macOS (arm64, x64), Linux glibc (arm64, x64) and Windows x64 the
package installs a small Node-API addon, `@joinbud/decorators-<platform>`. Every other platform,
and installs that skip optional dependencies, falls back to the bundled WASM build. Set
`JOINBUD_DECORATORS_BACKEND=wasm` to force WASM, and read `backend()` from
`@joinbud/decorators/lower` to see which one is in use. Neither path needs the Joinbud CLI.

## Type checking

`tsc` rejects `@` on a function (TS1206). Run the project's own `tsc` through:

```sh
joinbud-decorators typecheck -p tsconfig.json
```

It mirrors the program under `node_modules/.cache/joinbud-decorators/typecheck`, with decorated
files lowered and the rest hard-linked, so imports, `paths` and `rootDir` still resolve. Errors
are mapped back to the authored files, including a bad decorator argument on its `@` line. It
works with TS 5/6 and with TS 7 (tsgo), which has no JavaScript API. Project references
(`tsc -b`) are not supported.

Building the package needs `cargo` with the `wasm32-unknown-unknown` target; `wasm-opt` is
optional.

## Editors

Editors type-check a decorated module in _check mode_. The function stays exactly as written,
the decorators become spaces of the same length, and a tail of `__jbDecorate(f, [...])` calls
at the end of the file checks them. Every authored position is unchanged, so only positions
inside a decorator need mapping. `JB-DEC-*` problems show up as ordinary diagnostics.

| Editor                                                     | Setup                                                                                                                                                                                                                                                                                                                                             |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| VS Code                                                    | Install the Joinbud extension. It registers the tsserver plugin with VS Code's built-in TypeScript, for TS 5, 6 and 7 projects alike, and stays off in projects without `@joinbud/decorators`.                                                                                                                                                    |
| tsserver-based editors (vtsls, Sublime, WebStorm…), TS 5/6 | `"compilerOptions": { "plugins": [{ "name": "@joinbud/decorators" }] }` in tsconfig.                                                                                                                                                                                                                                                              |
| tsgo-based editors (TS 7 native preview, any LSP client)   | Use `joinbud-decorators lsp --stdio` as the TypeScript language server. It runs the workspace's `tsc --lsp --stdio` and maps between it and the editor. Like tsserver's "workspace version", this executes code from the workspace's `node_modules`: use it only in trusted workspaces, or pass `--tsc <path>` to pin a TypeScript you installed. |

Zed is not verified. Through vtsls it should take the tsconfig plugin above. For TS 7, point its
TypeScript language server at the proxy.
