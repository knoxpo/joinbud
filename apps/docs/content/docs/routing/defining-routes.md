# Defining routes

Declare your app's routes as a tree of plain objects with stable IDs, so every link, guard and data loader can refer to a route by ID.

Use `defineRoutes` for every route list: the root list of your app, and each list a lazy feature loads. It returns the list unchanged, but keeps the literal IDs, paths and query types, so TypeScript knows which IDs exist and which parameters each one needs.

## The root route and nested routes

Most apps start with one root route whose path is empty. An empty path consumes no URL segments, so the root matches every URL and can render the layout that wraps every page. Its children are the pages, and a child can have children of its own:

::example routing-define#tree

A few rules decide which route a URL reaches:

- Paths are relative to the parent. `product.reviews` has the path `reviews`, so its full URL is `/products/:productId/reviews`.
- A child with an empty path is the parent's index page. `/products/desk-lamp` reaches `product.details`.
- Declarations are tried in order, and the first complete match wins. Put specific paths before general ones.
- A `**` wildcard matches the rest of the URL inside its branch. Declare it last, as a not-found page.
- A route without a component is a group. It shares its path, parameters, guards and services with its children, and its outlet renders the active child directly.

## Matching a URL

A matcher recognizes a URL as a **plan**: the matched routes from the root down, with their parameters. A route's parameters include those of its ancestors:

::example routing-define#match

Recognizing a URL never imports components and never runs entry guards, so it is cheap and safe to call. `matcher.prefetch(href)` imports the lazy children and components a URL needs, also without running guards.

::demo routing-match Type a URL and see which routes the real matcher finds, with their parameters. Move the declaration of product.new after product: /products/new then reaches product with the parameter new, because the first complete match wins.

## Typed IDs and parameters

Build links from route IDs instead of writing paths by hand. `matcher.href` checks the ID and its parameters at compile time, and at run time checks that the URL it builds leads back to the same route:

::example routing-define#typed

`RouteMatchFor<typeof routes, 'product.reviews'>` is the match type for one route, with its inherited parameters and decoded query fields. Use it for helpers that take a specific route's match.

Parameters are whole path segments written `:name`. They arrive decoded, so a segment `desk%2Flamp` gives the parameter `desk/lamp`. Each route ID must be unique across the router. Dots in IDs, such as `product.reviews`, are only a naming convention.

## Redirect routes

A route with `redirectTo` replaces an old URL. Matching it does not commit anything; the navigation returns a `redirect` result, and your code decides whether to follow it. Pass `maxRedirects` to let the navigation follow redirects itself:

::example routing-define#redirect

A redirect route cannot also have a component, children, a lazy loader or resolvers. The router rejects that combination with `conflicting-route-fields`. Guards can redirect too; see [Guards](guards.md#redirects).

## Lazy features

Larger apps split routes into features that load on demand. `loadChildren` imports a feature's route list the first time a URL reaches into it, and `loadComponent` imports a page's component only when it renders:

::example routing#declare

To build a link into a lazy feature that has not loaded yet, the matcher needs to know which lazy routes enclose the target. Pass `lazyAncestors` in the matcher options:

::example routing#links

Generated routes supply `lazyAncestors` for you; see [Generated routes](generated-routes.md). A lazy child cannot redeclare a parameter it inherits; that fails with `shadowed-path-parameter`.

## Declaration fields

| Field                                                          | Purpose                                                                 |
| -------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `id`                                                           | Stable identifier, unique across the router and independent of the path |
| `path`                                                         | Literal segments, `:name` parameters, `''` or a terminal `**` wildcard  |
| `component` / `loadComponent`                                  | The renderer, or a function that imports it on demand                   |
| `children` / `loadChildren`                                    | Inline children, or a function that imports child declarations          |
| `outlet`                                                       | Render in a named outlet of the parent; see [Outlets](outlets.md)       |
| `query`, `strictQuery`                                         | Typed query fields, inherited by descendants; see [URLs](urls.md)       |
| `requiredOutlets`                                              | Named outlets that must be open whenever this route is active           |
| `redirectTo`                                                   | A root-relative URL to redirect to                                      |
| `providers`                                                    | Services owned by this route's injector                                 |
| `canMatch`, `canActivate`, `canActivateChild`, `canDeactivate` | [Guards](guards.md)                                                     |
| `resolve`                                                      | [Resolvers](resolvers.md)                                               |

## Pitfalls

- A route ID is an identity, not a label. Renaming it breaks every link, guard and saved generated contract that uses it, even if the path stays the same.
- Order matters. A `:productId` route declared before a literal `new` route catches `/products/new`.
- Changing a parameter value creates a new route instance with a new injector. Changing only a child keeps the parent's instance; see [The navigation lifecycle](navigation-lifecycle.md#route-owners).
- Give each independent application a distinct `rootId`, and use the same one on the server and in the browser.

## API reference

- [`defineRoutes`](/docs/api/router/defineRoutes), [`RouteDefinition`](/docs/api/router/RouteDefinition), [`RouteTarget`](/docs/api/router/RouteTarget), [`RouteMatchFor`](/docs/api/router/RouteMatchFor)
- [`createRouteMatcher`](/docs/api/router/createRouteMatcher), [`RouteMatcher`](/docs/api/router/RouteMatcher), [`RoutePlan`](/docs/api/router/RoutePlan), [`RouterOptions`](/docs/api/router/RouterOptions)
