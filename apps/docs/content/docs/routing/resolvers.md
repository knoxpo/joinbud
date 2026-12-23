# Resolvers and route data

Resolvers load the data a page needs before it renders, so a committed route always arrives with its data ready and the old page stays until then.

Use a resolver for data the page cannot render without, such as the product on a product page. For data that can arrive later, such as recommendations or a live stock count, use a [resource](../resources/index.md) in a route service instead, so the page renders first and fills in.

## Declaring resolvers

`resolve` maps names to `RouteResolver` functions. Each one receives the same context as an entry guard, plus `parentData`, and returns a value or a promise. Their results become the route's `data`, under the same names:

::example routing-resolvers#resolve

Resolvers run after every entry guard of the navigation has passed, so a resolver never loads data for a page the user may not open. The order within one navigation:

```steps From guards to data, for a product with a reviews page
# Entry guards | All of them pass before any resolver starts
# Resolvers of product | They start together and settle as a group
# Resolvers of reviews | They start together, with the data of product as parentData
# * Commit | The data of both routes is published with the snapshot
```

A route's own resolvers start together and settle as a group. A child's resolvers start only after its parent's have settled, and read them as `ctx.parentData`. Nothing is published until every route in the plan has resolved.

## Reading route data

In React, `useRoute().data` holds the nearest route's data. Without React, read it from the committed snapshot, where routes are keyed by their `instanceKey`:

::example routing-resolvers#navigate

::tabs React=routing-resolvers#page | Without React=routing-resolvers#read

Data is frozen and belongs to one snapshot. To change what the page shows, keep editable state in a route service, not in `data`.

## When resolvers run again

A route that stays in the new plan keeps its data when its parameters and declared query values are unchanged. Moving between a product's child pages does not reload the product. A new parameter value is a new route instance, so its resolvers run:

::example routing-resolvers#reuse

A navigation to the same URL reruns guards and resolvers. So does `revalidate: true`, which you can pass for any URL, for example after the user edits the product or their permissions change. [The navigation lifecycle](navigation-lifecycle.md#kept-routes) lists every condition.

## When a resolver fails

A resolver that throws rejects the navigation with its error. Nothing is published: the previous page, its data and its drafts stay as they were. Throw a `RouteError` with the code `record-not-found` when a record does not exist; on the server, that becomes a `404` response:

::example routing-resolvers#failure

Every resolver gets `ctx.abortSignal`. Pass it to `fetch` and other I/O, so a superseded navigation also stops its requests.

## Data from the server

Data that needs secrets or server-only checks should be resolved on the server. `@joinbud/router/server` runs your routes' guards and resolvers for each request, and the browser reuses what the server approved.

For the first page load, `prepareRouteDocument` runs the guards and resolvers before any HTML renders. `selectData` chooses which fields may be sent to the browser; by default none are:

::example route-server#server

The browser hydrates that data without running its resolvers again. For later navigations, `createRouteDataLoader` posts each plan to the server's data endpoint, where `handleRouteData` recognizes, authorizes and resolves it independently:

::example route-server#hydrate

```mermaid
sequenceDiagram
  participant Browser
  participant Server
  participant Routes as Server routes
  Browser->>Server: GET /account/sam
  Server->>Routes: prepareRouteDocument
  Routes->>Routes: guards, then resolvers
  Server-->>Browser: HTML with transfer JSON
  Browser->>Browser: readRouteTransfer, hydrate
  Note over Browser: no resolver runs again
  Browser->>Browser: navigate, client guards pass
  Browser->>Server: POST data endpoint with the plan
  Server->>Routes: handleRouteData
  Routes->>Routes: guards, then resolvers
  Server-->>Browser: approved data, 403 or 409
  Browser->>Browser: commit, or keep the current page
```

- `hydrate(transfer, generation, href)` checks the URL, the deployment generation, the root ID and every route instance against the transfer before it commits. A mismatch returns `route-match-conflict` and publishes nothing.
- With `loadData`, the client runs its own guards first, then the server's answer decides: data commits, a `403` becomes `denied`, a redirect becomes `redirect`, and a `409` becomes `route-match-conflict`. Client resolvers with names the server did not send run after the server's data arrives.
- A server running a different deployment generation answers `409`. The loader calls its optional `onStaleGeneration` once, so you can save drafts and reload the document.
- A network failure or unexpected status rejects with `RouteError('request-failed')`. An aborted navigation settles as `cancelled`.

[Server rendering](../rendering/index.md#routes-on-the-server) covers streaming the document itself.

## Pitfalls

- Resolvers must not change anything. They can run for attempts that are later superseded; keep writes in [actions](../resources/index.md).
- Read `inject()` before the first `await` in a resolver, as in a guard.
- Resolver names on one route are its data keys. A client resolver with the same name as a field from the server fails with `conflicting-data-key`.
- Transfer data is embedded in the HTML. Select only fields the user may see, and convert values JSON cannot hold, such as `bigint`, yourself.

## API reference

- [`RouteResolver`](/docs/api/router/RouteResolver), [`ResolvedData`](/docs/api/router/ResolvedData), [`EntryContext`](/docs/api/router/EntryContext), [`ActiveRoute`](/docs/api/router/ActiveRoute)
- [`createRouteDataLoader`](/docs/api/router/createRouteDataLoader), [`readRouteTransfer`](/docs/api/router/readRouteTransfer), [`RouteTransfer`](/docs/api/router/RouteTransfer), [`RouteDataLoader`](/docs/api/router/RouteDataLoader)
- [`prepareRouteDocument`](/docs/api/router/server/prepareRouteDocument), [`handleRouteData`](/docs/api/router/server/handleRouteData), [`useRoute`](/docs/api/react/router/useRoute)
