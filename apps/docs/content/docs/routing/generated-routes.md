# Generated routes

The native compiler can read your route declarations, or a folder of route files, and save a typed route contract that the router and your editor check against.

Hand-written `defineRoutes` trees, as in the rest of this section, are enough for most apps. Generate the contract when you want file-based routes, links into lazy features without writing `lazyAncestors` yourself, policy callbacks typed per route, or guards and resolvers that exist only on the server.

## What the generator produces

Add `joinbud.routes.json` next to your app's `package.json`, pointing at a module that exports a `defineRoutes` tree, a folder of route files, or both. `joinbud routes generate`, the Vite plugin and `joinbud check` write `.joinbud/routes.ts`, which exports:

- `routes` and `lazyAncestors`, for [`createRouteMatcher`](defining-routes.md#lazy-features) with a stable root ID;
- the `RouteId` and `NavigationTarget` types, for typed links;
- `CanActivateFn<Id>`, `CanDeactivateFn<Id>` and `ResolveFn<Id, Value>`, to type a [guard](guards.md) or [resolver](resolvers.md) against one route's params and query;
- `routeGeneration` and `routeGenerationSignal`, to pass as `generation` and `generationSignal` to `createNavigation`;
- `routeTable`, the path patterns the generator already split and checked, to pass as `routeTable` to `createRouteMatcher`.

The generator checks every path the way the router does at run time, so a path such as `docs/../x` fails generation with `JB-ROUTE-003` instead of failing when the router is created. With `routeTable`, the router reuses those checked patterns. The [Vite plugin](../vite.md) replaces the table with `undefined` in development and when the `aot` option turns `router` off; the router then checks every route itself, with the same results. A route whose path changed since generation, or a table from a newer generator, is also checked at run time.

`joinbud routes check` fails when the saved file is missing or stale, so continuous integration catches a route change that was not regenerated.

## File-based routes

With a `files` folder, directories become routes. `page.tsx` is a route's component, loaded on demand, and `layout.tsx` wraps its children. A `[productId]` directory is a path parameter, and an `@drawer` directory places its route in the `drawer` [named outlet](outlets.md). A `route.ts` file sets the route's ID, query codecs, providers, guards and resolvers.

## Server and client policies

`serverPolicies` and `clientPolicies` name modules that export a `policies` object keyed by route ID, with `canActivate`, `canActivateChild` and `resolve` entries. Vite imports only the module for the target it builds, so server-only code never reaches the browser bundle.

With server policies, the browser must get its data from the server: configure `createRouteDataLoader` as the navigation's `loadData`, as in [Data from the server](resolvers.md#data-from-the-server). Shared guards run before target-specific ones. Mark a route whose entry decision can only be made in the browser with `entryEnvironment: 'client'`, so server rendering reports it instead of guessing.

## Editing routes during development

When you save a route change, the Vite plugin regenerates the contract and expires `routeGenerationSignal`. A navigation created with that signal declines new attempts as `cancelled`, but keeps the current page, drafts and history, so the user can save work before reloading.

See [Route generation](../compiler.md#route-generation) for every option, file convention and command.

## API reference

- [`createRouteMatcher`](/docs/api/router/createRouteMatcher), [`RouterOptions`](/docs/api/router/RouterOptions), [`createNavigation`](/docs/api/router/createNavigation), [`NavigationOptions`](/docs/api/router/NavigationOptions)
- [`RoutePolicies`](/docs/api/router/RoutePolicies), [`createRouteDataLoader`](/docs/api/router/createRouteDataLoader)
