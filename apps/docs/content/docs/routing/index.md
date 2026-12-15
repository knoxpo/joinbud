# Routing

`@joinbud/router` maps URLs to a tree of typed routes, runs their guards and data loaders, and publishes the result for your views to render.

Routes have stable IDs, so links, guards and data are checked against your route tree by TypeScript and, optionally, by the native compiler. The router itself is headless and runs in Bun, the browser or a server. React rendering lives in `@joinbud/react/router`, and server request handling in `@joinbud/router/server`.

## A first router

A router maps URLs to a tree of routes, and each route names the component that renders it. This product catalog has a layout with two pages inside it:

::example route-outlets#routes

`products/desk-lamp` matches `product`, inside `shop`. The layout renders its active child with `RouterOutlet`, links use `RouterLink`, and a page reads its parameters with `useRoute()`:

::example route-outlets#components

To render, create a matcher for the routes, a navigation that owns the current location, and hand the navigation to `RouterProvider`:

::example route-outlets#render

The same three steps work on a server, in tests and in the browser.

## The route model

Four objects do all the work:

| Object     | Created with                 | Job                                                                                  |
| ---------- | ---------------------------- | ------------------------------------------------------------------------------------ |
| Route tree | `defineRoutes([...])`        | Static declarations: IDs, paths, children, outlets, guards and resolvers             |
| Matcher    | `createRouteMatcher(routes)` | Turns a URL into a plan of matched routes, and builds URLs from route IDs            |
| Navigation | `createNavigation(matcher)`  | Runs guards and resolvers for a target, then commits a snapshot of the active routes |
| Location   | `createBrowserLocation(...)` | Connects the navigation to browser history, or to an in-memory one                   |

Share one route tree and matcher across your app. Create one navigation per application mount, and one per server request.

A URL activates a branch of the tree, from the root route down to a page. Each matched route becomes a **route instance** with its own parameters, resolved data and child injector. A route that changes only its children keeps its instance, its services and its data.

## A route tree

A shop's routes, with the root layout at the top. Solid edges are the main outlet of each parent. The dashed edge is a named outlet, a second place where a child can render beside the main one:

```mermaid
flowchart TD
  App["app, path empty"] -->|main| Home["home, path empty"]
  App -->|main| Products["products"]
  App -->|main| Product["product, products/:productId"]
  App -.->|drawer| Cart["cart"]
  Product -->|main| Details["product.details, path empty"]
  Product -->|main| Reviews["product.reviews, reviews"]
```

The URL `/products/desk-lamp/reviews` activates `app`, `product` and `product.reviews`. Opening the cart adds `cart` in the `drawer` outlet, and the product page stays exactly as it was. [Defining routes](defining-routes.md) and [Outlets](outlets.md) cover both halves.

## Navigation at a glance

Every navigation, whether from a link, code or the back button, runs the same steps in the same order. Nothing on screen changes until the last step:

```mermaid
flowchart LR
  Target["Link, URL or back button"] --> Match["Match the URL"]
  Match --> Leave["Leave guards"]
  Leave --> Entry["Entry guards"]
  Entry --> Resolve["Resolvers"]
  Resolve --> Commit["Commit and write history"]
  Commit --> Render["Outlets render"]
```

A guard can stop the navigation at any step, and a newer navigation replaces an older one that is still running. In both cases the current page, its data and its unsaved drafts stay as they are. [The navigation lifecycle](navigation-lifecycle.md) shows each step in detail.

## Pages in this section

- [Defining routes](defining-routes.md): the root route, nested routes, parameters, typed IDs, redirects and lazy features.
- [Outlets](outlets.md): where child routes render, and named outlets that sit beside the main page.
- [URLs and query parameters](urls.md): parsing and writing URLs, and typed query fields.
- [The navigation lifecycle](navigation-lifecycle.md): what happens from a click to the rendered page, and how navigations are cancelled.
- [Guards](guards.md): entry guards, leave guards and asking before leaving unsaved work.
- [Resolvers and route data](resolvers.md): loading data before a page renders, on the client and on the server.
- [Locations](locations.md): browser history, in-memory history, and back and forward.
- [Generated routes](generated-routes.md): route contracts and file-based routes from the native compiler.

## Rendering with React

Provide one stable navigation to `RouterProvider` and render outlets in your layouts, as in [A first router](#a-first-router):

- `RouterOutlet` renders the primary child of the nearest route. `<RouterOutlet name="drawer" />` renders a named outlet. Wrap outlets whose routes use `loadComponent` in a React `Suspense` boundary.
- `RouterLink` renders a real anchor, so links work with the keyboard, in server HTML and in new tabs. A normal click runs a guarded navigation; `onResult` reports the outcome. Modified clicks, `target` other than `_self` and `download` links keep the browser's own behaviour.
- `useRoute()` returns the active route's `match`, `data` and `injector`. Components under a route resolve services from that route's injector with `useInject`.

`RouterProvider` also manages the page after each commit. Pass `title` to set `document.title` from the snapshot. After a navigation that changes the path or query, focus moves to the first `[data-route-focus]` element, else the first `h1`; pass `focus={false}` or your own function to change that. Pass the navigation's browser `location` to get scroll restoration on back and forward.

After each commit the provider checks outlet placement and reports `missing-router-outlet` or `duplicate-router-outlet` if a layout renders an active outlet zero or two times.

## API reference

- [`defineRoutes`](/docs/api/router/defineRoutes), [`RouteDefinition`](/docs/api/router/RouteDefinition), [`createRouteMatcher`](/docs/api/router/createRouteMatcher), [`RouteMatcher`](/docs/api/router/RouteMatcher)
- [`createNavigation`](/docs/api/router/createNavigation), [`Navigation`](/docs/api/router/Navigation), [`NavigationResult`](/docs/api/router/NavigationResult), [`NavigationSnapshot`](/docs/api/router/NavigationSnapshot)
- [`createBrowserLocation`](/docs/api/router/createBrowserLocation), [`createMemoryLocation`](/docs/api/router/createMemoryLocation), [`RouteError`](/docs/api/router/RouteError)
- [`RouterProvider`](/docs/api/react/router/RouterProvider), [`RouterOutlet`](/docs/api/react/router/RouterOutlet), [`RouterLink`](/docs/api/react/router/RouterLink), [`useRoute`](/docs/api/react/router/useRoute)
