# Compiler and bundlers

Joinbud's packages are ordinary JavaScript and work without any build step beyond TypeScript. The native compiler, written in Rust, adds three optional features on top: a saved, typed route contract generated from your route declarations, compiled components that read signals without explicit hooks, and build-time analysis of unused services. It also powers hot service replacement in development.

You use the compiler through a bundler plugin, either `@joinbud/vite` for Vite or `@joinbud/bun` for Bun's bundler. The [CLI](cli.md) runs the same analysis in `joinbud check` and in the language server.

## Choosing a bundler

Both plugins run the same compiler, generate the same route contract and write the same build receipt, so `joinbud check`, `analyze`, `preview` and `package` treat their output alike. They differ in what surrounds the bundle:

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

## The Vite plugin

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

| Option            | Effect                                                                                                                                                                                                  |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `routes`          | Generate the saved route contract configured by `joinbud.routes.json` before bundling, and regenerate it when route sources change                                                                      |
| `transforms`      | Compile components marked with `'use joinbud'` and write a provider analysis report for production builds                                                                                               |
| `compiler`        | Native compiler settings: `binary` (path to `joinbud-compiler`), `timeoutMs` per operation and `maxPending` concurrent analyses                                                                         |
| `compute`         | Rust crates whose exported functions become importable bindings. See [Rust compute](/docs/compute)                                                                                                      |
| `computeProcess`  | Also build a native executable for the functions a server build calls. `true` builds for this machine; `{ target: '<rust triple>' }` for another target, which needs that target and a linker installed |
| `computeOptimize` | Run Binaryen's `wasm-opt -Os --strip-debug` on the linked compute module: `true` finds `wasm-opt` on the `PATH`, a string is its path. Off by default; the build fails when it is asked for and missing |

The `joinbud` CLI sets `JOINBUD_COMPILER` for every Bun process it starts, and the configuration above, which `joinbud create` writes for you, passes it to the plugin, so builds always use the compiler that matches your CLI. A feature you enable fails explicitly if the native compiler is unavailable. When `binary` is not set, the plugin reads `JOINBUD_COMPILER` itself, so running Vite or Bun directly works as long as that variable names the compiler.

Limits the compiler applies to each source file:

- A file larger than 1 MiB is rejected, not passed through.
- Brackets nested deeper than 10,000 levels are reported as a syntax error. The count is lexical, so a file with that many unmatched opening brackets inside strings or comments is refused too.
- `timeoutMs` (5 seconds by default) covers the time the compiler spends on one file. Time a file waits behind others in a large build does not count.

## The Bun plugin

`@joinbud/bun` brings the same features to Bun's bundler. Install it as a development dependency with any package manager. Building and serving need Bun 1.4 or later:

::pm add -D @joinbud/bun @joinbud/compiler

### With the CLI

Pass `--bundler bun` to `joinbud dev` or `joinbud build`:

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

### With Bun.build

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

The plugin takes the same `routes`, `transforms`, `compiler`, `compute` and `computeOptimize` options as the Vite plugin, plus `root` (default: the working directory) and `inspect`, which keeps the development inspection hooks in the bundle (default `false`).

## Route generation

Place `joinbud.routes.json` next to your application's `package.json`:

```json
{ "entry": "src/routes.ts" }
```

| Field            | Meaning                                                                      |
| ---------------- | ---------------------------------------------------------------------------- |
| `entry`          | A TypeScript module that exports a `defineRoutes` tree                       |
| `exportName`     | The export to read from `entry`; defaults to `routes`                        |
| `files`          | A directory of file-convention routes                                        |
| `serverPolicies` | A module of server-only guards and resolvers, such as `src/access.server.ts` |
| `clientPolicies` | A module of browser-only guards and resolvers                                |

`entry` and `files` can be used together or alone. The compiler follows static local imports, including literal lazy `loadChildren` modules.

Run `joinbud routes generate`, or let a bundler plugin and `joinbud check` do it. The result is `.joinbud/routes.ts`, which exports:

- `routes` and `lazyAncestors`, to pass to `createRouteMatcher` with a stable root ID
- the `RouteId` and `NavigationTarget` types
- `CanActivateFn<Id>`, `CanDeactivateFn<Id>` and `ResolveFn<Id, Value>` for typing policy callbacks against a specific route
- `routeGeneration` and `routeGenerationSignal`, to pass as `generation` and `generationSignal` to `createNavigation`

`joinbud routes check` fails if the saved file is missing or stale. The generated file includes a SHA-256 revision of its inputs and is replaced atomically, so a failed generation leaves the last good contract in place.

### File conventions

With `files` set, directories under that folder become routes:

| Source          | Meaning                                                                                                 |
| --------------- | ------------------------------------------------------------------------------------------------------- |
| `page.tsx`      | The route's component, loaded on demand through `loadComponent`                                         |
| `layout.tsx`    | A layout that renders its children; a `page.tsx` next to it becomes its index child                     |
| `route.ts`      | `export const route = { ... }` with a literal `id` and any query codecs, providers, guards or resolvers |
| `[workspaceId]` | A path parameter inherited by descendants                                                               |
| `@inspector`    | Places the nested route in the `inspector` named outlet                                                 |

Literal directories sort ahead of parameter directories. A route without an authored ID gets one derived from its folder path with a `file:` prefix. Duplicate IDs fail generation.

### Server and client policies

Policy modules export a `policies` object keyed by route ID, with `canActivate`, `canActivateChild` and `resolve` entries. Both bundler plugins import only the module for the target being built, so server-only code never reaches the browser bundle. When you use `serverPolicies`, configure a browser `loadData` endpoint; see [Server rendering](rendering/index.md#routes-on-the-server).

### Editing routes during development

With Vite, when a route edit is saved, the plugin regenerates the contract and announces the new revision instead of reloading the page. Navigation created with the expired `routeGenerationSignal` declines new attempts but keeps the current page, form drafts and history. Save any drafts, then reload to adopt the new routes. A rejected edit shows the diagnostic and keeps the last good contract. Bun's development server regenerates the contract on its next rebuild and reloads the page.

## Compiled components

With `transforms: true`, put the `'use joinbud'` directive inside the body of a named, top-level, synchronous function component whose body ends by returning its JSX. Inside it, plain `const` declarations can create a signal, inject a service, or derive a value from earlier local signals, and the returned JSX can read signals directly. The compiler lowers these to the explicit React hooks, so React still renders the component.

Signal reads in the returned JSX become `useRenderValue` calls. Without the compiler, you write the same thing by hand:

::example compiler-build#render-value

`useRenderValue` is built on `captureSignalReads` from `@joinbud/signals`, which you can use directly to integrate signals with another renderer. It evaluates a function once and records what it read. Subscribing is a separate step, so a render that is thrown away never leaves a subscription behind:

::example compiler-build#capture

Unsupported code, such as conditional state or hooks inside the returned expression, produces the diagnostic `JB-REACT-001` at its source location, in the build, in `joinbud check` and in your editor. Compiled components opt out of React Compiler memoization; other components remain eligible.

## Provider analysis

Creating a top-level token, service or `computed` runs nothing, so the compiler marks the call as pure and the bundler drops it when no retained code refers to it. A descriptor whose arguments have side effects is left alone. For a service that is private to its module and only reached through `inject(...)` followed by a named member, the members nothing asks for are blanked (`prune-member`); anything less certain keeps the whole service. A production build writes the decisions to `joinbud/compiler-report.json` in the output directory, and `joinbud analyze` prints them. Each decision has a `key`, an `action` and a `reason`:

::example compiler-build#providers

## Hot service replacement

When you edit a service during development, a full reload loses the page's state: form drafts, open panels, counters. Hot service replacement swaps the service's code in place instead. It needs the Vite development server.

`joinbudHotDescriptors()` from `@joinbud/vite/hmr` is a Vite plugin that attaches stable descriptor IDs to services in `.joinbud.ts` modules:

::example hot-replacement#plugin

Each version of a module becomes a `HotDefinition`. Its `create` function receives the state captured from the previous version, and its `compatibility` string says whether that state still fits:

::example hot-replacement#definition

A registry from `createHotRegistry` in `@joinbud/devtools` applies each new version. Compatible replacements keep existing callbacks working against the new code. Incompatible ones return a new mount key, so you can remount the owning React subtree, and old callbacks throw instead of running stale code. Keep this code behind a development-only entry, such as `if (import.meta.hot)`.

::example hot-replacement#replace

`inspectRuntime(target)` from `@joinbud/devtools` reports counts, identities and status for one signal, scope, injector, form node or resource created with development instrumentation. It never includes application values and returns `undefined` in production. The registry's own `inspect()` reports the generation and status of each hot service:

::example hot-replacement#inspect

## The compiler host

`@joinbud/compiler` is the low-level client both bundler plugins use. You need it only for custom build integrations. `createCompilerHost(options)` starts a persistent native process, and `generateRoutes`, `transform` and `analyze` send it work. Every request carries a build generation from `beginBuild()`, so results from a superseded build are rejected rather than mixed into the new one:

::example compiler-build#host

`analyze` is the cheapest request and returns metrics for one source file. The host caches results by source ID and revision, so increase `sourceRevision` whenever the source changes:

::example native-analysis#analyze

For [Rust compute](/docs/compute), `discoverCompute(root, buildGeneration)` reads a crate's contract and `computeEntry(roots, live, buildGeneration, kind)` returns the crate to link as `{ source, manifest }`: Rust source that exports the live set, and its Cargo manifest. The manifest is generated from `cargo metadata`, so this request needs `cargo`. Pass the result to `buildComputeEntry(entry, dir, target, kind, live, options)`, which writes the crate and compiles it; `options` takes `optimize` and, for a native executable, `triple`. The [compute guide](/docs/compute#with-another-build-tool) shows the whole sequence.

## API reference

- [`joinbud`](/docs/api/vite/joinbud), [`JoinbudOptions`](/docs/api/vite/JoinbudOptions), [`joinbudHotDescriptors`](/docs/api/vite/hmr/joinbudHotDescriptors)
- [`joinbud` for Bun](/docs/api/bun/joinbud), [`build`](/docs/api/bun/build), [`JoinbudOptions` for Bun](/docs/api/bun/JoinbudOptions), [`BuildOptions`](/docs/api/bun/BuildOptions)
- [`createCompilerHost`](/docs/api/compiler/createCompilerHost), [`CompilerHost`](/docs/api/compiler/CompilerHost), [`CompilerOptions`](/docs/api/compiler/CompilerOptions), [`buildComputeEntry`](/docs/api/compiler/buildComputeEntry), [`ComputeCompileOptions`](/docs/api/compiler/ComputeCompileOptions)
- [`createHotRegistry`](/docs/api/devtools/createHotRegistry), [`HotRegistry`](/docs/api/devtools/HotRegistry), [`inspectRuntime`](/docs/api/devtools/inspectRuntime)
