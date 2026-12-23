# Vite plugin

`@joinbud/vite` runs the Joinbud [compiler](compiler.md) inside Vite: it generates the route contract, compiles components and analyzes providers during the build. A second plugin in the package supports [hot service replacement](compiler.md#hot-service-replacement) in development.

## Choosing a bundler

Both plugins run the same compiler, generate the same route contract and write the same build receipt, so [`joinbud check`](cli/check.md), [`analyze`](cli/analyze.md), [`preview`](cli/preview.md) and [`package`](cli/package.md) treat their output alike. They differ in what surrounds the bundle:

|                                                                | Vite (`@joinbud/vite`)         | Bun (`@joinbud/bun`)                   |
| -------------------------------------------------------------- | ------------------------------ | -------------------------------------- |
| Route generation and the `JB-REACT-001` diagnostics            | Yes                            | Yes                                    |
| Compiled components and provider analysis                      | Yes                            | Yes                                    |
| Server and client policy selection                             | Yes                            | Yes                                    |
| Compiler report and build receipt for `analyze` and the editor | Yes                            | Yes                                    |
| Development server                                             | Vite, with React Fast Refresh  | Bun's HTML dev server, with hot reload |
| Page kept after a route edit, hot service replacement          | Yes                            | Not yet: a route edit reloads the page |
| Vite and Rollup plugins                                        | Yes                            | No; Bun plugins only                   |
| Extra installs                                                 | `vite`, `@vitejs/plugin-react` | None beyond Bun                        |

Vite is the default and the most complete. Choose [Bun](bun.md) when you want one tool for installing, testing and bundling and don't need Vite plugins.

## Install

::pm add -D @joinbud/vite @joinbud/compiler vite @vitejs/plugin-react

## Configure

Add `joinbud()` before the React plugin:

```ts
import { joinbud } from '@joinbud/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [
    joinbud({ routes: true, transforms: true, compiler: { binary: process.env.JOINBUD_COMPILER } }),
    react(),
  ],
  build: { manifest: true },
});
```

| Option            | Effect                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `routes`          | Generate the saved route contract configured by `joinbud.routes.json` before bundling, and regenerate it when route sources change                                                                                                                                                                                                                                                                                                                         |
| `transforms`      | Compile components marked with `'use joinbud'` and write a provider analysis report for production builds                                                                                                                                                                                                                                                                                                                                                  |
| `decorators`      | Lower `@decorator` functions with `@joinbud/decorators` before anything else reads the module. See [Decorators](decorators.md)                                                                                                                                                                                                                                                                                                                             |
| `compiler`        | Native compiler settings: `binary` (path to `joinbud-compiler`), `timeoutMs` per operation and `maxPending` concurrent analyses                                                                                                                                                                                                                                                                                                                            |
| `compute`         | Rust crates whose exported functions become importable bindings. See [Rust compute](/docs/compute)                                                                                                                                                                                                                                                                                                                                                         |
| `computeProcess`  | Also build a native executable for the functions a server build calls. `true` builds for this machine; `{ target: '<rust triple>' }` for another target, which needs that target and a linker installed                                                                                                                                                                                                                                                    |
| `computeOptimize` | Run Binaryen's `wasm-opt -Os --strip-debug` on the linked compute module: `true` finds `wasm-opt` on the `PATH`, a string is its path. Off by default; the build fails when it is asked for and missing                                                                                                                                                                                                                                                    |
| `aot`             | Which framework areas a production build compiles ahead of time ([ADR-23](https://github.com/knoxpo/joinbud/blob/main/docs/decisions/ADR-23-aot-and-jit-modes.md)): `true` (default) for all, `false` for none, or `{ router, di, components, forms }`. The development server always runs the run-time path. The build lists each area and unit in `joinbud/compiler-report.json`. See [Ahead-of-time compilation](compiler.md#ahead-of-time-compilation) |

The `joinbud` CLI sets `JOINBUD_COMPILER` for every Bun process it starts, and the configuration above, which `joinbud create` writes for you, passes it to the plugin, so builds always use the compiler that matches your CLI. A feature you enable fails explicitly if the native compiler is unavailable. When `binary` is not set, the plugin reads `JOINBUD_COMPILER` itself, so running Vite or Bun directly works as long as that variable names the compiler.

Limits the compiler applies to each source file:

- A file larger than 1 MiB is rejected, not passed through.
- Brackets nested deeper than 10,000 levels are reported as a syntax error. The count is lexical, so a file with that many unmatched opening brackets inside strings or comments is refused too.
- `timeoutMs` (5 seconds by default) covers the time the compiler spends on one file. Time a file waits behind others in a large build does not count.

## What a build does

```steps The plugin during a production build
# Link Rust functions | Only with the compute option
- [Two passes](compute.md#what-the-build-does): The first finds which functions the bundle calls, and only those are linked
# Write the route contract | Only with the routes option
- [.joinbud/routes.ts](compiler.md#route-generation): Your editor and joinbud check read the same file
# Compile each module | One file at a time, before Vite removes the types
- [Decorated functions](decorators.md): Lowered first, with the decorators option
- [Marked components](compiler.md#compiled-components): Compiled with the transforms option
# Report | After bundling
- [joinbud/compiler-report.json](cli/analyze.md): In the output directory, with each decision and its reason
- .joinbud/build-client.json: The receipt that ties the report to this build
```

In development the plugin writes the route contract and compiles each module in the same way, but makes no report. A compute module then contains every exported function, because there is no bundle to search for calls. See [what happens when you save](plugins.md#in-development).

## With the CLI

[`joinbud dev`](cli/dev.md) and [`joinbud build`](cli/build.md) use Vite unless `--bundler bun` or `joinbud.bundler` in `package.json` selects Bun.

## API reference

- [`joinbud`](/docs/api/vite/joinbud), [`JoinbudOptions`](/docs/api/vite/JoinbudOptions), [`joinbudHotDescriptors`](/docs/api/vite/hmr/joinbudHotDescriptors)
