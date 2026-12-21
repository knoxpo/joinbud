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
optional. Editor support is not done yet.
