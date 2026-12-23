# Compiler

Joinbud's packages are ordinary JavaScript and work without any build step beyond TypeScript. The native compiler, written in Rust, adds three optional features on top: a saved, typed route contract generated from your route declarations, compiled components that read signals without explicit hooks, and build-time analysis of unused services. It also gives services the stable names that hot replacement needs in development.

You use the compiler through a bundler plugin, either the [Vite plugin](vite.md) or the [Bun plugin](bun.md). The [CLI](cli/index.md) runs the same analysis in `joinbud check` and in the language server.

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

Run [`joinbud routes generate`](cli/routes.md), or let a bundler plugin and `joinbud check` do it. The result is `.joinbud/routes.ts`, which exports:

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

With `transforms: true`, put the `'use joinbud'` directive inside the body of a named, top-level, synchronous function component. The body starts with `const` declarations that create a signal, inject a service, or derive a value from earlier local signals; the compiler lowers these to the explicit React hooks, so React still renders the component.

Everything after those declarations is the render, and it can read signals directly. It can hold more local constants, early returns, `if` and `switch` branches, and loops that build lists, as long as it calls no hooks and declares no `function`, `class` or `var` (keep helpers outside the component or as `const`). The compiler wraps the render in one `useRenderValue` call. Without the compiler, you write the same thing by hand, and it works with React Compiler too:

::example compiler-build#render-value

`useRenderValue` is built on `captureReads` from `@joinbud/delta`, which you can use directly to integrate signals with another renderer. It evaluates a function once and records what it read. Subscribing is a separate step, so a render that is thrown away never leaves a subscription behind:

::example compiler-build#capture

::demo tools-compile Simulated: choose a component and compare it with the output recorded from the compiler. Signals, computed values and services become React hooks, and the rest of the function moves into useRenderValue. A service injected after a return is refused with JB-REACT-001.

Unsupported code, such as state created after the render has started or a hook inside a branch, produces the diagnostic `JB-REACT-001` at its source location, in the build, in `joinbud check` and in your editor. Compiled components opt out of React Compiler memoization; other components remain eligible.

## Provider analysis

Creating a top-level token, service or `computed` runs nothing, so the compiler marks the call as pure and the bundler drops it when no retained code refers to it. A descriptor whose arguments have side effects is left alone. For a service that is private to its module and only reached through `inject(...)` followed by a named member, the members nothing asks for are blanked (`prune-member`); anything less certain keeps the whole service. A production build writes the decisions to `joinbud/compiler-report.json` in the output directory, and `joinbud analyze` prints them. Each decision has a `key`, an `action` and a `reason`:

::example compiler-build#providers

## Ahead-of-time compilation

The `aot` option of the [Vite](vite.md#configure) and [Bun](bun.md) plugins selects which framework areas a production build compiles ahead of time: `router`, `di`, `components` and `forms`. The run-time path every package already has stays the reference, and anything the compiler cannot prove stays on it, unit by unit, with the reason in `joinbud/compiler-report.json` and in [`joinbud analyze`](cli/analyze.md). The strategy is ADR-23 in the repository. Today the router area emits code: the generated [route table](routing/generated-routes.md#what-the-generator-produces), with one report unit per route. For DI the compiler reports provider conflicts in inline `createInjector` lists at build time (`JB-DI-003`, `JB-DI-004`, see [providers](dependency-injection/providers.md)); grouping providers stays at run time, where it costs about 2 µs for 60 providers. The `components` area is the [compiled components](#compiled-components) above. The `forms` area wraps each `group` and `variant` whose members are written out in `formPlan`, with its keys; reading shapes is under 1% of building a form, so this is for the report rather than for speed.

::example compiler-aot#aot

## Hot service replacement

When you edit a service during development, a full reload loses the page's state: form drafts, open panels, counters. Hot service replacement swaps the service's code in place instead. It needs the Vite development server.

`joinbudHotDescriptors()` from `@joinbud/vite/hmr` is a Vite plugin that attaches stable descriptor IDs to services in `.joinbud.ts` modules:

::example hot-replacement#plugin

Each version of a module becomes a `HotDefinition`. Its `create` function receives the state captured from the previous version, and its `compatibility` string says whether that state still fits:

::example hot-replacement#definition

A registry from `createHotRegistry` in `@joinbud/devtools` applies each new version. Compatible replacements keep existing callbacks working against the new code. Incompatible ones return a new mount key, so you can remount the owning React subtree, and old callbacks throw instead of running stale code. Keep this code behind a development-only entry, such as `if (import.meta.hot)`.

::demo tools-hot Call a service, then save edits of it. A compatible edit keeps the count and the callback, a new compatibility string starts fresh and makes the old callback throw, and an edit that throws leaves the previous version running.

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

- [`joinbudHotDescriptors`](/docs/api/vite/hmr/joinbudHotDescriptors)
- [`createCompilerHost`](/docs/api/compiler/createCompilerHost), [`CompilerHost`](/docs/api/compiler/CompilerHost), [`CompilerOptions`](/docs/api/compiler/CompilerOptions), [`buildComputeEntry`](/docs/api/compiler/buildComputeEntry), [`ComputeCompileOptions`](/docs/api/compiler/ComputeCompileOptions)
- [`createHotRegistry`](/docs/api/devtools/createHotRegistry), [`HotRegistry`](/docs/api/devtools/HotRegistry), [`inspectRuntime`](/docs/api/devtools/inspectRuntime)
