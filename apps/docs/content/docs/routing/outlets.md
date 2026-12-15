# Outlets

An outlet is the place in a layout where a child route renders: each route has one main outlet and can add named outlets beside it.

Use the main outlet for ordinary page navigation, where one child replaces another. Use a named outlet for a panel that opens next to the current page and has its own URL state, such as a cart drawer, an inspector or a chat pane. A pasted link restores both the page and the open panel.

## The main outlet

`RouterProvider` renders the top-level outlet, which shows the root route. Each route's component then renders `<RouterOutlet />` where its active child should appear. A route without a component renders its main outlet directly, so a group route needs no layout of its own.

```mermaid
flowchart TD
  Provider["RouterProvider"] --> Top["top-level outlet"]
  Top --> Shop["shop: ShopLayout"]
  Shop -->|main outlet| Product["product: ProductPage"]
  Shop -->|drawer outlet| Cart["cart: CartDrawer"]
  Product -->|main outlet| Reviews["reviews: nested page"]
```

An outlet always belongs to the nearest route rendered above it. Two layouts can each have an outlet called `drawer` without clashing.

## Named outlets

Give a child route `outlet: 'drawer'` to place it in its parent's `drawer` outlet instead of the main one. The layout renders that outlet with a name. `fallback` is what shows while nothing is open there:

::example routing-outlets#layout

::example routing-outlets#routes

## Opening and closing a named outlet

A named outlet has no path of its own in the address bar. Its state travels in the URL's query, so `matcher.outletHref` builds the link for you. Pass the plan you are on, the route that owns the outlet, the outlet's name and the child's path segments:

::example routing-outlets#open

The result keeps the main page and adds the drawer, so `/products/desk-lamp` becomes `/products/desk-lamp?__jb_outlet=...`. Navigating to it keeps the `product` route instance, its data and its services. Pass `null` instead of the segments to close the outlet and everything inside it. Other open outlets are kept.

Pass `null` as the owner to address an outlet on the router root itself, for a route declared at the top level with an `outlet`.

Named outlets nest. Here an invoice route owns an `inspector` outlet, and its history view opens there beside the items page:

::example routing#outlets

## Required outlets

List outlet names in `requiredOutlets` when a route makes no sense without them, for example a split view that must always show its detail pane. A URL that activates the route without those branches fails with `missing-required-outlet`.

## How it relates to the other pieces

- Each route in a named outlet is a full route instance. It has its own guards, resolvers, data and injector, and runs through the same [navigation lifecycle](navigation-lifecycle.md).
- Opening or closing a named outlet does not rerun the main page's guards or resolvers, because its parameters and query values are unchanged. The exception is a navigation that loads its data from a server endpoint; see [Resolvers](resolvers.md#data-from-the-server).
- [URLs and query parameters](urls.md#named-outlets-in-the-url) explains how outlet branches are written in the URL.

## Pitfalls

- Render each active outlet exactly once. After each commit, `RouterProvider` reports `missing-router-outlet` if a layout does not render an outlet that has an active route, and `duplicate-router-outlet` if it renders it twice.
- Outlet names must be non-empty. Omit `name` for the main outlet; an empty or whitespace-only name throws `invalid-outlet-name`.
- Build outlet links with `outletHref`. The `__jb_outlet` key is reserved, and its value records the owner's route IDs, so a hand-written one breaks when routes move.
- Wrap an outlet whose routes use `loadComponent` in a React `Suspense` boundary.

## API reference

- [`RouterOutlet`](/docs/api/react/router/RouterOutlet), [`RouterProvider`](/docs/api/react/router/RouterProvider), [`RouterLink`](/docs/api/react/router/RouterLink)
- [`RouteMatcher`](/docs/api/router/RouteMatcher), [`RouteDefinition`](/docs/api/router/RouteDefinition), [`OutletBranch`](/docs/api/router/OutletBranch), [`OwnerTrail`](/docs/api/router/OwnerTrail)
