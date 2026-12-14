# Routing

`@joinbud/router` is a typed, first-party router. Routes have stable IDs, so links, guards and data are checked against your route tree by TypeScript and, optionally, by the native compiler. The router itself is headless and runs in Bun, the browser or a server. React rendering lives in `@joinbud/react/router`, and server request handling in `@joinbud/router/server`.

## A first router

A router maps URLs to a tree of routes, and each route names the component that renders it. This product catalog has a layout with two pages inside it:

::example route-outlets#routes

`products/desk-lamp` matches `product`, inside `shop`. The layout renders its active child with `RouterOutlet`, links use `RouterLink`, and a page reads its parameters with `useRoute()`:

::example route-outlets#components

To render, create a matcher for the routes, a navigation that owns the current location, and hand the navigation to `RouterProvider`:

::example route-outlets#render

The same three steps work on a server, in tests and in the browser. The rest of this guide covers each piece in turn.

## Declaring routes

`defineRoutes([...])` preserves the literal IDs, paths and query types of your declarations, so TypeScript knows which route IDs exist and which parameters each one needs. A declaration accepts these fields:

| Field                                                                     | Purpose                                                                              |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `id`                                                                      | Stable identifier, unique across the router and independent of the path              |
| `path`                                                                    | Literal segments, whole-segment `:name` parameters, `''` or a terminal `**` wildcard |
| `component` / `loadComponent`                                             | The renderer, or a function that imports it on demand                                |
| `children` / `loadChildren`                                               | Inline children, or a function that imports child declarations                       |
| `outlet`                                                                  | Place this route in a named outlet of its parent instead of the primary one          |
| `query`                                                                   | Query codecs, inherited by descendants                                               |
| `providers`                                                               | Services owned by this route's injector                                              |
| `canMatch`, `canActivate`, `canActivateChild`, `canDeactivate`, `resolve` | Policies, described below                                                            |

Parameters are inherited, so a child of `workspaces/:workspaceId` can read `workspaceId`. Recognition tries declarations in order and picks the first complete match. A group route may omit its component.

## Matching and links

Larger apps split routes into features that load on demand. Here an invoice feature is loaded only when a URL reaches into it, and its history view opens in a named `inspector` outlet next to the main page:

::example routing#declare

`createRouteMatcher(routes, { rootId })` builds a matcher. Give each independent application a distinct `rootId`, and use the same one on the server and in the browser. Build links from route IDs rather than writing paths by hand, and recognize URLs to read their parameters:

::example routing#links

- `matcher.href({ routeId, params, query })` builds a canonical URL from a route ID and checks that the URL actually leads back to that route.
- `matcher.recognize(href)` returns a plan. `plan.get(id)` gives that route's typed `params`, decoded `queryParams`, the raw `queryParamMap` and an `instanceKey`.
- `matcher.queryHref(plan, id, changes, removals)` updates some query fields of an active route while keeping unrelated keys, the fragment and outlets.
- `matcher.outletHref(plan, owner, name, segments)` opens, changes or (with `null`) closes one named outlet while keeping the rest of the URL.

Recognizing or building a URL never imports components. Lazy child declarations load only when a URL needs them. To build a link into a lazy feature that has not loaded yet, pass `lazyAncestors` in the matcher options, as above; generated routes supply it for you.

### Query parameters

`defineQuery` declares typed query fields with built-in codecs. Recognized values arrive decoded, and `queryHref` changes some fields while leaving the rest of the URL alone:

::example routing#query

Defaults are omitted from serialized URLs. When the built-in codecs do not fit, write your own with `parse` and `serialize` functions:

::example routing#codec

### Named outlets

A route with `outlet: 'inspector'` renders in its parent's `inspector` outlet, alongside the primary child. Each named branch has its own shareable URL state, so opening an inspector does not change the main page, and a pasted link restores both:

::example routing#outlets

The full [routing example](/docs/examples/routing) also shows how outlet URLs parse and how malformed URLs fail.

## Navigation

`createNavigation(matcher, { injector, location })` creates a navigation controller. Create one per application mount or server request. The location adapter connects it to history: in the browser, pass `createBrowserLocation(window, rootId)`; in tests and on the server, `createMemoryLocation(href)`:

::example routing#history

`navigation.navigate(target, options)` accepts a URL or a typed target and resolves to a result:

| Status                    | Meaning                                                                   |
| ------------------------- | ------------------------------------------------------------------------- |
| `committed`               | The new snapshot is published                                             |
| `denied`                  | A guard refused; the current route, data and drafts are untouched         |
| `redirect`                | A guard returned `{ redirectTo }`; your code decides whether to follow it |
| `superseded`, `cancelled` | A newer navigation or an abort replaced this one                          |
| `route-match-conflict`    | The server recognized a different plan than the client expected           |

Failed imports, invalid input and failed resolvers reject the promise. `navigation.current()` returns the last committed snapshot, and `subscribe` announces committed snapshots only. Options include `history: 'push' | 'replace' | 'none'` and `revalidate: true` to rerun guards and resolvers for an unchanged route.

### Guards and resolvers

Routes can decide whether they may be entered or left, and load their data before anything renders. This invoice editor refuses archived invoices, resolves a title, and refuses to close while its draft has unsaved text:

::example route-navigation#policies

Navigating to it runs those policies. A denied navigation leaves the current route, its data and its drafts exactly as they were:

::example route-navigation#navigate

Policies run in a fixed order:

1. `canMatch` decides whether a declaration is a candidate at all, before its children are imported.
2. `canDeactivate` runs for exiting routes, deepest first. It sees the committed route, its injector and the proposed destination, which makes it the place to protect unsaved drafts.
3. `canActivateChild` on ancestors, then `canActivate` on the candidate, run parent before child.
4. `resolve` functions run after all guards, parents before children, and their results become the route's `data`.

Guards return `true`, `false` or `{ redirectTo: href }`. Every callback receives an `abortSignal`, and may call `inject()` synchronously; capture what you need before the first `await`. Starting a new navigation aborts the previous one, and late results from a superseded attempt are never published.

Each route instance gets a child injector under its parent's, with the route's `providers`. Retained routes keep their injector across navigations. Services created for a candidate that is denied or abandoned are released.

### Confirming before leaving

Instead of refusing outright, a leave guard can ask the user. Register one confirmation UI under `LEAVE_CONFIRMATION` with `createLeaveConfirmation`, and call it from `canDeactivate`:

::example route-navigation#confirm

Choosing Leave lets the navigation continue; it does not discard the draft by itself. If a newer navigation supersedes this one, the dialog's cleanup runs and the guard sees an aborted signal.

## Rendering with React

Provide one stable navigation to `RouterProvider` and render outlets in your layouts, as in [A first router](#a-first-router):

- `RouterOutlet` renders the primary child of the nearest route. `<RouterOutlet name="inspector" />` renders a named outlet. Wrap outlets whose routes use `loadComponent` in a React `Suspense` boundary.
- `RouterLink` renders a real anchor, so links work with the keyboard, in server HTML and in new tabs. A normal click runs a guarded navigation; `onResult` reports the outcome.
- `useRoute()` returns the active route's `match`, `data` and `injector`. Components under a route resolve services from that route's injector with `useInject`.

After each commit the provider checks outlet placement and reports `missing-router-outlet` or `duplicate-router-outlet` if a layout renders an active outlet zero or two times.

## Server data and generated routes

On the server, `prepareRouteDocument` runs guards and resolvers for a document request before any HTML is rendered:

::example route-server#server

The browser then hydrates the approved data without running resolvers again, and fetches guarded data from the server for later navigations:

::example route-server#hydrate

See [Server rendering](server-rendering.md#routes-on-the-server) for streaming the document itself.

The native compiler can generate a saved, typed route contract from `joinbud.routes.json`, including file-based routes and target-specific policy modules. See [Compiler and Vite](compiler.md#route-generation).

## API reference

- [`defineRoutes`](/docs/api/router/defineRoutes), [`RouteDefinition`](/docs/api/router/RouteDefinition), [`createRouteMatcher`](/docs/api/router/createRouteMatcher), [`RouteMatcher`](/docs/api/router/RouteMatcher)
- [`defineQuery`](/docs/api/router/defineQuery), [`query`](/docs/api/router/query), [`QueryCodec`](/docs/api/router/QueryCodec)
- [`createNavigation`](/docs/api/router/createNavigation), [`Navigation`](/docs/api/router/Navigation), [`NavigationResult`](/docs/api/router/NavigationResult), [`NavigateOptions`](/docs/api/router/NavigateOptions)
- [`createBrowserLocation`](/docs/api/router/createBrowserLocation), [`createMemoryLocation`](/docs/api/router/createMemoryLocation), [`RouteError`](/docs/api/router/RouteError)
- [`createLeaveConfirmation`](/docs/api/router/createLeaveConfirmation), [`LEAVE_CONFIRMATION`](/docs/api/router/LEAVE_CONFIRMATION), [`prepareRouteDocument`](/docs/api/router/server/prepareRouteDocument), [`createRouteDataLoader`](/docs/api/router/createRouteDataLoader)
- [`RouterProvider`](/docs/api/react/router/RouterProvider), [`RouterOutlet`](/docs/api/react/router/RouterOutlet), [`RouterLink`](/docs/api/react/router/RouterLink), [`useRoute`](/docs/api/react/router/useRoute)
