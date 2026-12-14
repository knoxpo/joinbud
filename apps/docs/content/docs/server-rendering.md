# Server rendering

`@joinbud/ssr` renders React on the server with one isolated owner per request, streams the HTML on Bun or Node, and transfers approved state to the browser for hydration. `@joinbud/router/server` adds guarded route documents and data requests on top.

The package has four entry points:

| Entry                 | Contents                                                                     |
| --------------------- | ---------------------------------------------------------------------------- |
| `@joinbud/ssr`        | Transfer writer and hydration registry, usable on both sides                 |
| `@joinbud/ssr/server` | Request scopes and Web Streams rendering                                     |
| `@joinbud/ssr/node`   | Rendering to a Node writable stream                                          |
| `@joinbud/ssr/rsc`    | Request services for React Server Components (`react-server` condition only) |

## Request scopes

A server handles many requests at once, often for different users. If services lived in one shared injector, one user's data could end up in another user's page. So every request gets its own `RequestScope` from `createRequestScope(request.signal, providers)`. The scope owns an independent root injector, which starts inactive, so no UI effects run on the server. Services, caches and loaders from one request are never visible to another.

Request-specific values, such as the signed-in user, go in `providers`:

::example streaming#request-scope

- `scope.injector` resolves request services.
- `scope.load(run)` starts server I/O owned by the request. `run` receives an abort signal; observe it, and include any asynchronous cleanup in the promise you return. A request stays alive until its loaders settle.
- `scope.signal` aborts when the client disconnects, the stream fails or the request completes.
- `scope.close()` stops owned work, waits for it and releases the injector once.

Capture the request explicitly in services rather than reading global state.

## Streaming HTML

Streaming sends the page to the browser as React renders it, instead of waiting for the whole tree. The request scope must stay alive for as long as that takes, and stop as soon as the client goes away. The two stream functions handle both for you.

On Bun or any Web Streams host, `renderRequestStream(scope, element)` uses React's Web Streams renderer and returns a `ReadableStream`. The scope stays alive until the stream ends, fails, is cancelled or the request aborts:

::example streaming#web-stream

On Node, `pipeRequest(scope, element, writable)` uses React's pipeable renderer and waits for the writable to finish, fail or close early. Node requests have no abort signal, so connect client disconnects to an `AbortController` whose signal you pass to `createRequestScope`:

::example streaming#node-stream

Both accept an optional `onError` callback. React may recover from an error in a late Suspense boundary by switching that boundary to client rendering; the callback receives the diagnostic while the scope stays open for delivery.

`bindRequestStream(scope, stream)` ties any other Web Stream, such as a React Server Components Flight response, to the same request lifetime:

::example streaming#bind-stream

## Transferring state

Server-rendered values must reach the browser so the first client render matches the HTML. If the browser started from different values, React would throw away the server's HTML. Joinbud transfers only fields you explicitly approve, so private server data cannot leak into the page by accident. The steps below follow a checkout page whose amount due includes store credit applied on the server.

**1. Define what may be transferred.** A `TransferSchema` has a stable `root` and a list of versioned `TransferSlot`s. Each slot has an `id`, a `version` and `encode`/`decode` functions. `bigintSlot(id)` is a built-in slot for `bigint` values:

::example streaming#transfer-schema

Payloads are limited to 256 KiB and a nesting depth of 32 by default; change these with `maxBytes` and `maxDepth` on the schema. Values must encode to plain, finite JSON.

**2. Capture values on the server.** `createTransferWriter(schema, generation)` captures values with `capture(scope, slot, value)`. `seal(boundaries)` takes the names of the boundaries that will read the values and returns text that is safe to embed in an inert JSON script element:

::example streaming#transfer-capture

**3. Restore them in the browser.** `createHydrationRegistry(schema).open(generation, payload)` validates the payload and returns a snapshot, and `snapshot.read(scope, slot)` returns a transferred value. Restore source values before creating linked or computed signals and before activating client effects, so derived state starts from the server's values:

::example streaming#hydrate

**4. Release them after hydration.** Each boundary calls `snapshot.complete(boundary)` once React has hydrated it. While a boundary is still waiting, its reads come from the immutable snapshot, even if live state has already changed. After the last one, the retained values are released:

::example streaming#boundaries

## React Server Components

`@joinbud/ssr/rsc` is exported only under the `react-server` package condition, so it cannot be imported into a browser bundle by accident. `resolveRequestService(scope, key)` resolves a server-only service, such as the authenticated principal, from the request scope. Use it to decide which props to pass to client components, so only the decision, not the private value, reaches the browser:

::example rsc#principal

## Routes on the server

`prepareRouteDocument(request, matcher, options)` handles a document `GET`. It creates a fresh injector and navigation for the request, then runs server guards before any resolver. The result is either a `Response`, for a denial (403), an unmatched route (404) or an approved redirect (307), or a prepared document with a `navigation`, a `snapshot`, a `transfer` and a `close()` method. Render with the accepted snapshot, then call `close()` when streaming completes, fails or aborts.

`RouteServerOptions` configures it:

- `generation` identifies the saved route contract. The client must use the same value.
- `providers(request)` returns request-local providers, such as the authenticated user.
- `selectData(route)` chooses which resolved fields to send to the browser. By default nothing is sent, so private server data stays on the server.

In the browser, validate the transfer with `readRouteTransfer` and call `await navigation.hydrate(transfer, generation, href)` before the first render. The client repeats recognition, checks that the plan matches the server's and reuses the approved data without fetching it again.

For later navigations, pass `createRouteDataLoader(endpoint, generation)` as the navigation's `loadData` option and handle that endpoint's `POST` with `handleRouteData(request, matcher, options)`. The server authorizes each request independently. A denial keeps the current page and drafts, and a plan mismatch returns `route-match-conflict`.

::example route-server#server

::example route-server#hydrate

## API reference

- [`createRequestScope`](/docs/api/ssr/server/createRequestScope), [`RequestScope`](/docs/api/ssr/server/RequestScope), [`renderRequestStream`](/docs/api/ssr/server/renderRequestStream), [`bindRequestStream`](/docs/api/ssr/server/bindRequestStream)
- [`pipeRequest`](/docs/api/ssr/node/pipeRequest), [`resolveRequestService`](/docs/api/ssr/rsc/resolveRequestService)
- [`createTransferWriter`](/docs/api/ssr/createTransferWriter), [`createHydrationRegistry`](/docs/api/ssr/createHydrationRegistry), [`TransferSchema`](/docs/api/ssr/TransferSchema), [`TransferSlot`](/docs/api/ssr/TransferSlot), [`bigintSlot`](/docs/api/ssr/bigintSlot)
- [`prepareRouteDocument`](/docs/api/router/server/prepareRouteDocument), [`handleRouteData`](/docs/api/router/server/handleRouteData), [`RouteServerOptions`](/docs/api/router/server/RouteServerOptions)
- [`createRouteDataLoader`](/docs/api/router/createRouteDataLoader), [`readRouteTransfer`](/docs/api/router/readRouteTransfer)
