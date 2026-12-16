# Native compiler, Vite and saved route contracts

Joinbud's application packages run as ordinary JavaScript. The [explicit fixture](../apps/compiled-routes/fallback.mjs) resolves a service, updates a signal and formats a typed route with the compiler plugin absent. Applications that use generated routes or marked component syntax need the native compiler during their build.

## Route generation

Place `joinbud.routes.json` beside the application package manifest. The [working configuration](../apps/compiled-routes/joinbud.routes.json) uses `entry` for the explicit TS module and `files` for the optional convention directory. Either field can be used alone. `exportName` selects a named `defineRoutes` export in the explicit entry and defaults to `routes`. Explicit compilation follows statically resolved local imports, including literal lazy child modules, in a package declaring `@joinbud/router`.

Run `joinbud routes generate` in the application package, then typecheck. Import `routes`, `lazyAncestors` and the `NavigationTarget` type from `.joinbud/routes.ts`. Pass the index and a stable root ID to `createRouteMatcher`. All policies, codecs, React adapters, navigation and serialization then use the application router. `joinbud routes check` fails for missing or stale saved output. The Vite plugin's `routes: true` option builds this contract before bundling and regenerates it on watched changes. Generated output includes its SHA-256 revision. The compiler records inputs by package-relative name, takes an exclusive writer lock, rechecks the saved sources and replaces the complete module in a single rename. A conflict leaves the last complete generated module available for inspection and fails the build.

| Source                      | Route semantics                                                                                                                                                      |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `page.tsx` or `page.jsx`    | The default export is loaded through `loadComponent`. Recognition does not evaluate it.                                                                              |
| `layout.tsx`                | Owns the route's renderer and children. A page in the same directory becomes a primary index child.                                                                  |
| `route.ts`                  | Export `const route = { ... }` with a literal ID and any typed query codecs, providers, guards or resolvers. Structural properties are owned by the file convention. |
| `[workspaceId]`             | Adds a required path parameter inherited by descendants. Directories without a declaration fold into the next path.                                                  |
| `@inspector`                | Places the next route into that named outlet of the enclosing declaration.                                                                                           |
| Literal sibling directories | Sorted ahead of parameter directories. Use explicit configuration for other matching priorities.                                                                     |

An authored ID survives file moves. The default ID uses the folder path relative to `files` with a `file:` prefix. A co-located page below a layout uses the owning ID plus `.index`. A duplicate ID or conflicting root mount across authoring modes fails generation. The generator reports unsupported static shapes. Arbitrary dynamic application code can still use the explicit runtime router. The checked fixture covers named outlets, inherited parameters, typed codecs and a cold link into separately imported route declarations. [Runnable comparison](../apps/compiled-routes/main.mts) · [Type acceptance cases](../apps/compiled-routes/types.mts)

## Typed policy callbacks

The saved module exports `CanActivateFn<Id>`, `CanDeactivateFn<Id>` and `ResolveFn<Id, Value>` for its application’s `RouteId` union. An entry guard or resolver reads decoded parameters and codec outputs from `context.route`. A leave guard reads the exiting owner through `context.current` and `context.injector`. It can inspect a different route in the proposed destination with `context.to.get(id)`. Each stage receives the attempt’s `abortSignal`. The router package also exposes `RouteMatchFor<Routes, Id>` for explicit route trees.

A callback that helps define its own route tree needs a declaration boundary for TypeScript inference. For an individually exported guard, type the exported value as `EntryGuard` and check the implementation with the saved `CanActivateFn` type. The declaration can then import the guard by name and use `canActivate: [mayRead]`.

```ts
import type { EntryGuard } from '@joinbud/router';
import type { CanActivateFn } from './.joinbud/routes.ts';

export const mayRead: EntryGuard = (({ route, abortSignal }) => {
  const workspace: string = route.params.workspaceId;
  const compact: boolean = route.queryParams.view.compact;
  return !abortSignal.aborted && workspace.length > 0 && compact;
}) satisfies CanActivateFn<'audit'>;
```

For grouped policies, the individual callbacks can carry the saved aliases directly. Export their registrations under an explicit `RoutePolicies` annotation. Reference the individual policy fields from a file companion, whose structural fields must remain statically enumerable. Both patterns keep the route declarations independent of the callback implementation types. The fixture covers a named child which inherits an ancestor’s workspace parameter and query codecs, plus a denied departure that preserves its dirty draft. [Authored callbacks](../apps/compiled-routes/policies.mts), [runtime proof](../apps/compiled-routes/main.mts) and [positive and negative type cases](../apps/compiled-routes/types.mts)

## Component instrumentation

Enable `joinbud({ transforms: true })` in the Vite plugins. Put `'use joinbud'` inside a synchronous, named, top-level component function whose body ends in a returned render expression. The native pass resolves imported bindings and aliases. Unconditional local `const` bindings can allocate a one-argument signal, inject one service token, or compute from preceding stable local signals using a zero-argument arrow and ordinary arithmetic, logical or conditional expressions. The rendered expression can depend on changing props and conditional signal reads. Unsupported captures, conditional state and hooks inside the return expression produce `JB-REACT-001` with a source byte offset.

The transform keeps React responsible for the component call. It lowers state and service ownership to explicit hooks and uses one dependency capture for the returned expression. Each render attempt owns a private capture. Subscriptions attach at commit, compare dependency versions and release on cleanup. External-store snapshot identity changes between render attempts. The pass preserves directives and emits source-mapped byte edits. A lowered function opts out of React Compiler memoization because React Compiler cannot infer mutation of Joinbud signals. Ordinary sibling functions remain eligible for React Compiler.

The [React fixture](../apps/compiled-routes/react.config.mts) runs Joinbud before Vite's React and Babel plugins. It verifies explicit and transformed components with and without the pinned React Compiler. `bun apps/compiled-routes/verify-browser.mts` runs both production artifacts in the installed Chrome and checks DOM interactions, mapped TSX locations and the emitted JavaScript. [Official React integration](https://react.dev/learn/react-compiler/installation) · [Vite React plugin integration](https://github.com/vitejs/vite-plugin-react/tree/main/packages/plugin-react#babel-react-compiler)

## Provider analysis and build evidence

The compiler marks a recognized top-level token, service or computed constructor pure when argument evaluation is inert, whether or not the result is exported or referenced: the annotation only states that the call does nothing observable. Vite performs final dead-code elimination. Observable arguments and dynamic scope access retain their ordinary JavaScript semantics. Members of a service factory are blanked only under the closed-module proof in ADR-07; composed multi-provider lists, overrides and arbitrary application calls receive no annotation. Each saved decision names the package-relative module and local declaration, records the action and explains the reason. Runtime token identity still comes from the actual descriptor object.

The native service caches successful transform payloads by source content, logical module, compiler process, environment, options and active build. A new build invalidates cached transform eligibility. The host checks source revisions, generation and framing and rejects late or malformed responses. An enabled compiler feature fails explicitly when its native process is unavailable.

A completed Vite build emits `joinbud/compiler-report.json` in the environment's output directory. `.joinbud/build-<environment>.json` records that path, the completed build generation and the saved route generation when enabled. Editor overlays remain separate from these saved build records. [Compiler API example](../apps/docs/examples/compiler-build.ts)

## Live route edits

The generated route module exports `routeGeneration` and `routeGenerationSignal`. Pass them as `generation` and `generationSignal` to `createNavigation` along with the application injector. The first value identifies the saved contract for data requests and hydration. Only the Vite development browser supplies the signal.

A rejected edit leaves the saved declarations and active page intact. The browser shows the diagnostic and a new SSR import fails closed until the edit is corrected. When a new revision succeeds, the plugin announces the revision instead of reloading the page. Navigation using the expired signal cancels outstanding attempts and declines new ones. The committed route, form and history stay available. Preserve any draft, then explicitly reload to adopt the new contract. This conservative reset applies even if a change might be compatible. The plugin does not replay submissions or migrate business data.

Run `bun apps/compiled-routes/verify-route-hmr.mts` after the workspace build. Chrome keeps an edited input and a delayed resolver open while a duplicate ID is introduced, then tests addition, removal and changes to the ID, path, query, provider and resolver. Each accepted browser notification must match the saved declarations and Vite SSR import. The test also verifies cancellation, snapshot identity and the explicit reload.
