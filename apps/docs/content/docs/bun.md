# Bun plugin

`@joinbud/bun` brings the Joinbud [compiler](compiler.md) to Bun's bundler and development server: route generation, compiled components and provider analysis, with no Vite install.

## Choosing a bundler

Both plugins run the same compiler, generate the same route contract and write the same build receipt, so [`joinbud check`](cli/check.md), [`analyze`](cli/analyze.md), [`preview`](cli/preview.md) and [`package`](cli/package.md) treat their output alike. They differ in what surrounds the bundle:

|                                                                | Vite (`@joinbud/vite`)         | Bun (`@joinbud/bun`)                   |
| -------------------------------------------------------------- | ------------------------------ | -------------------------------------- |
| Route generation and the `JB-REACT-001` diagnostics            | Yes                            | Yes                                    |
| Compiled components and provider analysis                      | Yes                            | Yes                                    |
| Server and client policy selection                             | Yes                            | Yes                                    |
| Compiler report and build receipt for `analyze` and the editor | Yes                            | Yes                                    |
| Development server                                             | Vite, with React Fast Refresh  | Bun's HTML dev server, with hot reload |
| Route edits without a reload, hot service replacement          | Yes                            | Not yet: a route edit reloads the page |
| Vite and Rollup plugins                                        | Yes                            | No; Bun plugins only                   |
| Extra installs                                                 | `vite`, `@vitejs/plugin-react` | None beyond Bun                        |

Vite is the default and the most complete. Choose Bun when you want one tool for installing, testing and bundling and don't need Vite plugins.

## Install

Install `@joinbud/bun` as a development dependency with any package manager. Building and serving need Bun 1.4 or later:

::pm add -D @joinbud/bun @joinbud/compiler

## With the CLI

Pass `--bundler bun` to [`joinbud dev`](cli/dev.md) or [`joinbud build`](cli/build.md):

```sh
joinbud dev --bundler bun
joinbud build --bundler bun
```

To make Bun the default for an app, set `joinbud.bundler` in its `package.json`. A `--bundler` flag still overrides it:

```json
{
  "joinbud": { "bundler": "bun" }
}
```

`joinbud build --bundler bun` runs `joinbud check`, bundles `index.html` into `dist/`, and writes `dist/joinbud/manifest.json`, which lists the emitted files in the same shape as Vite's manifest. `joinbud dev --bundler bun` starts Bun's development server on `index.html`. It loads the plugin from `bunfig.toml`, which `joinbud create` writes:

```toml
[serve.static]
plugins = ["@joinbud/bun/serve"]
```

The `@joinbud/bun/serve` entry enables routes and transforms and uses the compiler the CLI selects.

## With Bun.build

`build()` is the production build the CLI runs. It empties the output directory, bundles for the browser with minification, code splitting and linked source maps, and writes the manifest, the compiler report and the build receipt:

```ts
import { build } from '@joinbud/bun';

await build({
  routes: true,
  transforms: true,
  compiler: { binary: process.env.JOINBUD_COMPILER },
});
```

It takes the plugin options plus `root`, `entrypoints` (default `['index.html']`), `outdir` (default `dist`) and `config`, which is passed to `Bun.build`. When the build fails, it throws an `AggregateError` with Bun's messages. The output directory is emptied before each build, so `build` refuses an `outdir` that contains one of the entry points.

For full control, add the plugin to your own `Bun.build` call. With `compute`, the plugin bundles once in memory first to find which Rust functions the bundle calls, and links only those. A `browser` target compiles for the client; `bun` and `node` targets compile for the server, which selects the server policy module:

::example bun-build#plugin

The plugin takes the same `routes`, `transforms`, `decorators`, `compiler`, `compute`, `computeOptimize` and `aot` options as the [Vite plugin](vite.md#configure), plus `root` (default: the working directory) and `inspect`, which keeps the development inspection hooks in the bundle (default `false`).

## API reference

- [`joinbud` for Bun](/docs/api/bun/joinbud), [`build`](/docs/api/bun/build), [`JoinbudOptions` for Bun](/docs/api/bun/JoinbudOptions), [`BuildOptions`](/docs/api/bun/BuildOptions)
