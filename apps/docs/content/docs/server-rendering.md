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

Every request gets its own `RequestScope` from `createRequestScope(request.signal, providers)`. The scope owns an independent root injector, which starts inactive, so no UI effects run on the server. Services, caches and loaders from one request are never visible to another.

- `scope.injector` resolves request services.
- `scope.load(run)` starts server I/O owned by the request. `run` receives an abort signal; observe it, and include any asynchronous cleanup in the promise you return. A request stays alive until its loaders settle.
- `scope.signal` aborts when the client disconnects, the stream fails or the request completes.
- `scope.close()` stops owned work, waits for it and releases the injector once.

Provide authenticated, request-specific values, such as the current user, through `providers`. Capture the request explicitly in services rather than reading global state.

## Streaming HTML

On Bun or any Web Streams host, `renderRequestStream(scope, element)` uses React's Web Streams renderer and returns a `ReadableStream`. The scope stays alive until the stream ends, fails, is cancelled or the request aborts.

On Node, `pipeRequest(scope, element, writable)` uses React's pipeable renderer and waits for the writable to finish, fail or close early. Connect client disconnects to an `AbortController` whose signal you passed to `createRequestScope`.

Both accept an optional `onError` callback. React may recover from an error in a late Suspense boundary by switching that boundary to client rendering; the callback receives the diagnostic while the scope stays open for delivery.

`bindRequestStream(scope, stream)` ties any other Web Stream, such as a React Server Components Flight response, to the same request lifetime.

## Transferring state

Server-rendered values must reach the browser so the first client render matches the HTML. Joinbud transfers only fields you explicitly approve:

1. Define a `TransferSchema` with a stable `root` and a list of versioned `TransferSlot`s. Each slot has an `id`, a `version` and `encode`/`decode` functions. `bigintSlot(id)` is a built-in slot for `bigint` values.
2. On the server, `createTransferWriter(schema, generation)` captures values with `capture(scope, slot, value)`. `seal(boundaries)` takes the names of the boundaries that will read the values and returns text that is safe to embed in an inert JSON script element.
3. In the browser, `createHydrationRegistry(schema).open(generation, payload)` validates the payload and returns a snapshot. `snapshot.read(scope, slot)` returns the transferred value.
4. Each boundary calls `snapshot.complete(boundary)` once React has hydrated it. After the last one, the retained values are released.

Payloads are limited to 256 KiB and a nesting depth of 32 by default; change these with `maxBytes` and `maxDepth`. Values must encode to plain, finite JSON. Decoders receive untrusted input and should validate it.

Restore transferred source values before creating linked or computed signals and before activating client effects, so derived state starts from the server's values. While a boundary is still waiting to hydrate, its reads come from the immutable snapshot, even if live state has already changed.

The example captures a bigint and a linked override, restores them in the order above, then renders and streams with both Web Streams and Node:

::example streaming

## React Server Components

`@joinbud/ssr/rsc` is exported only under the `react-server` package condition, so it cannot be imported into a browser bundle by accident. `resolveRequestService(scope, key)` resolves a server-only service, such as the authenticated principal, from the request scope before you choose which props to pass to client components.

::example rsc

## Routes on the server

`prepareRouteDocument(request, matcher, options)` handles a document `GET`. It creates a fresh injector and navigation for the request, then runs server guards before any resolver. The result is either a `Response`, for a denial (403), an unmatched route (404) or an approved redirect (307), or a prepared document with a `navigation`, a `snapshot`, a `transfer` and a `close()` method. Render with the accepted snapshot, then call `close()` when streaming completes, fails or aborts.

`RouteServerOptions` configures it:

- `generation` identifies the saved route contract. The client must use the same value.
- `providers(request)` returns request-local providers, such as the authenticated user.
- `selectData(route)` chooses which resolved fields to send to the browser. By default nothing is sent, so private server data stays on the server.

In the browser, validate the transfer with `readRouteTransfer` and call `await navigation.hydrate(transfer, generation, href)` before the first render. The client repeats recognition, checks that the plan matches the server's and reuses the approved data without fetching it again.

For later navigations, pass `createRouteDataLoader(endpoint, generation)` as the navigation's `loadData` option and handle that endpoint's `POST` with `handleRouteData(request, matcher, options)`. The server authorizes each request independently. A denial keeps the current page and drafts, and a plan mismatch returns `route-match-conflict`.

::example route-server

## API reference

- [`createRequestScope`](/docs/api/ssr/server/createRequestScope), [`RequestScope`](/docs/api/ssr/server/RequestScope), [`renderRequestStream`](/docs/api/ssr/server/renderRequestStream), [`bindRequestStream`](/docs/api/ssr/server/bindRequestStream)
- [`pipeRequest`](/docs/api/ssr/node/pipeRequest), [`resolveRequestService`](/docs/api/ssr/rsc/resolveRequestService)
- [`createTransferWriter`](/docs/api/ssr/createTransferWriter), [`createHydrationRegistry`](/docs/api/ssr/createHydrationRegistry), [`TransferSchema`](/docs/api/ssr/TransferSchema), [`TransferSlot`](/docs/api/ssr/TransferSlot), [`bigintSlot`](/docs/api/ssr/bigintSlot)
- [`prepareRouteDocument`](/docs/api/router/server/prepareRouteDocument), [`handleRouteData`](/docs/api/router/server/handleRouteData), [`RouteServerOptions`](/docs/api/router/server/RouteServerOptions)
- [`createRouteDataLoader`](/docs/api/router/createRouteDataLoader), [`readRouteTransfer`](/docs/api/router/readRouteTransfer)
