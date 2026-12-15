# Routes and data on the server

`@joinbud/router/server` runs a request's guards and resolvers before any HTML renders, and the browser hydrates the router from the data the server approved.

Use it when pages are protected, or when their data needs secrets or a database the browser cannot reach. The same route paths and components render on both sides; only the policies and resolvers differ.

## Shared and server-only declarations

The server and the browser share route IDs, paths and components. The page reads `useRoute().data`, which on the server holds the resolver's result and in the browser holds the transferred copy. Both must have the same shape:

::example rendering-routes#shared

The server's declaration adds the resolver, which may read a database and drop private fields. `selectData` chooses what is written into the page; by default nothing is:

::example rendering-routes#server-routes

`generation` names the deployment. The browser must pass the same value. Hydration and data requests from a different build are refused, so one build never reads data shaped for another.

## Rendering the document

`prepareRouteDocument(request, matcher, options)` handles a `GET` or `HEAD`. It creates a fresh root injector and navigation for the request, runs server guards and then resolvers. It returns one of two things:

```mermaid
flowchart TD
  Get["GET request"] --> Prepare["prepareRouteDocument"]
  Prepare --> Guards["Guards, then resolvers"]
  Guards -->|denied| Forbidden["Response 403"]
  Guards -->|no match or record-not-found| NotFound["Response 404"]
  Guards -->|redirect| Redirect["Response 307"]
  Guards -->|committed| Prepared["Prepared document"]
  Prepared --> Render["Render and stream"]
  Render --> Close["close"]
```

Send a `Response` as it is. A prepared document has a `navigation` to render with `RouterProvider`, a `transfer` to embed in the page, and a `close()` method that releases the request's route owners:

::example rendering-routes#document

The request scope owns the stream. Its signal aborts when the stream ends, fails or the client leaves, and that calls `prepared.close()`. React writes the text of a script element as it is, without escaping, and the transfer carries text from the URL. Embed it with `serializeRouteTransfer(prepared.transfer)`, which returns JSON that cannot end the element early; `JSON.parse` reads it back unchanged.

## Hydrating in the browser

The browser's routes have the same paths and components but no server resolvers. `navigation.hydrate(transfer, generation, href)` checks the URL, the generation, the root and every route instance against the transfer, then commits the server's data without running a resolver or sending a request:

::example rendering-routes#client

If anything differs, `hydrate` returns `route-match-conflict` and publishes nothing.

## Later navigations

After hydration, the browser navigates on its own. `createRouteDataLoader(endpoint, generation)`, passed as `loadData`, posts each navigation's plan to your data endpoint. Handle that `POST` with `handleRouteData(request, matcher, options)`, which recognizes, authorizes and resolves the target independently. The account example shows both halves:

::example route-server#server

::example route-server#hydrate

A denial keeps the current page and its drafts. A server on a different generation answers `409 stale-generation`, and the loader calls its optional `onStaleGeneration` once so you can save drafts and reload. [Resolvers and route data](../routing/resolvers.md#data-from-the-server) lists every outcome.

## Routes that need the browser

Mark a route with `entryEnvironment: 'client'` if it needs a decision only the browser can make before it shows, such as a permission stored on the device. A server navigation to it fails with `client-entry-requires-boundary`, and `prepareRouteDocument` answers 500, instead of rendering a page the browser would then refuse.

## Generated routes

With the native compiler, put server guards and resolvers in a `serverPolicies` module. The bundler plugin imports it only into the server build, and it then requires a browser `loadData` endpoint. See [Compiler and bundlers](../compiler.md).

## Pitfalls

- **Rendering fields the browser does not receive.** The server's `data` holds every resolver's result; the browser's holds only what `selectData` returned. A component that reads an unselected field renders it on the server and `undefined` in the browser, and hydration fails.
- **Private data in `selectData`.** The transfer is in the page source. Select only what the user may see.
- **Values JSON cannot hold.** Transfer data must be plain JSON. Convert `bigint`, `Date` and similar values yourself.
- **Forgetting `close()`.** The route owners and the request's root injector then stay alive until the request's abort signal fires.
- **Two root injectors.** `prepareRouteDocument` builds its own root from `options.providers`; it does not use a request scope's injector. Provide request values, such as the user, through `options.providers`.

## API reference

- [`prepareRouteDocument`](/docs/api/router/server/prepareRouteDocument), [`PreparedDocument`](/docs/api/router/server/PreparedDocument), [`handleRouteData`](/docs/api/router/server/handleRouteData), [`RouteServerOptions`](/docs/api/router/server/RouteServerOptions)
- [`readRouteTransfer`](/docs/api/router/readRouteTransfer), [`RouteTransfer`](/docs/api/router/RouteTransfer), [`createRouteDataLoader`](/docs/api/router/createRouteDataLoader), [`NavigationOptions`](/docs/api/router/NavigationOptions)
- [`RouterProvider`](/docs/api/react/router/RouterProvider), [`useRoute`](/docs/api/react/router/useRoute)
