# 1.R4 · Guarded route requests and initial transfer

The server entry point is `@joinbud/router/server`. Declare authenticated request providers and server-only resolvers in a server module. Client declarations use the same stable IDs, paths, outlet model and shared recognition policies. Browser imports use `@joinbud/router`. [Executable server/client example](../apps/docs/examples/route-server.ts)

## Document request

`prepareRouteDocument(request, matcher, options)` creates a fresh injector and navigation controller for each GET or HEAD. Server guards decide access before critical resolvers run. A client-only entry requirement marked `entryEnvironment: 'client'` produces a configuration error at initial SSR. This revision implements the explicit configuration-error branch of the design. Detection depends on marking browser-only preconditions in the shared declaration.

For an accepted document, the host receives `navigation`, `snapshot`, `transfer` and `close()`. Render using the accepted request-owned snapshot. Keep the context open through stream completion, error or abort and call `close()` at that boundary. The request abort signal also releases the context. An unaccepted document returns a Fetch Response, including 403 for denial, 404 for an unmatched route or an explicit `RouteError('record-not-found')`, and 307 for an approved root-relative redirect.

`selectData(frame)` explicitly chooses portable fields. The default selects none. The transfer contains protocol version 1, the saved generation, root ID, canonical href, ordered instance keys and approved records. The validator copies plain data, freezes the result, and rejects unsupported values, dangerous record keys, excessive size or depth. Applications must codec non-JSON types such as bigint deliberately. Embed transfer data in a CSP-compatible way. `serializeRouteTransfer(transfer)` returns JSON that is safe inside a script element; other HTML sinks need their own escaping.

## Initial client snapshot

Create the browser controller with the same root and generation, then call `await navigation.hydrate(transfer, generation, initialHref)` before the first render. The client verifies the URL and generation, repeats shared prefix recognition, and compares root and ordered instance keys. It reuses the server-approved data and defers further entry decisions, requests and resolution until a new navigation. A mismatched plan returns `route-match-conflict` without publishing anything. A browser-only fragment does not change the server snapshot used for this initial match.

## Subsequent data requests

Pass `createRouteDataLoader(endpoint, generation)` to the client's `loadData` navigation option. Use `handleRouteData(request, matcher, options)` for POST at that endpoint. The body carries protocol, generation, rootId, canonical href without a fragment, and the client's ordered instanceKeys. Browser requests carry same-origin credentials and the navigation abort signal. The server independently recognizes and authorizes the incoming target. It compares the generation, root and expected branches before running critical resolvers. The client validates the returned generation, URL, root and branch identities before publishing. Distinct client resolver keys can add local data.

| HTTP result                                          | Client behavior                                                             |
| ---------------------------------------------------- | --------------------------------------------------------------------------- |
| 200 with data                                        | Commit only the approved transfer for this still-current navigation.        |
| 200 with redirect                                    | Return the explicit root-relative redirect to the host.                     |
| 403                                                  | Keep the committed route, owners and drafts.                                |
| 409                                                  | Report `route-match-conflict`. Recovery requires an explicit new action.    |
| Invalid input, unsupported method or failed resolver | Return the corresponding HTTP error and keep the previous UI on the client. |

The handler refuses a request whose `Origin` header differs from the application's origin with 403 `forbidden-origin`. The origin is taken from the request URL; behind a proxy that terminates TLS or rewrites the host, set `RouteServerOptions.origin` to the public origin, such as `https://shop.example`. `RouteServerOptions.onError` receives errors thrown by request-owned cleanup after the response; they are logged when it is omitted. A request from another deployment generation receives 409 `stale-generation` before recognition. The client reports it as `route-match-conflict` and calls the loader's optional `onStaleGeneration` once, so the host can save drafts and choose a document reload without looping. A network failure or unexpected HTTP status rejects with `RouteError('request-failed')`; an aborted navigation settles as `cancelled`.

## Verified scope

`bun test packages/router` exercises interleaved A/B request roots, explicit cleanup and abort, browser-only entry failure, independent authorization, plan/generation mismatch before data, redirects, allowlisted values, malformed transfer and first-hydration reuse.

`bun run --cwd packages/router test:browser` also serves real local document and data endpoints to Chrome. It checks an unauthenticated document denial, one initial resolver execution, matching server HTML and client route data with zero hydration fetches, a successful typed navigation POST, and one POST each for denial and conflict. Both rejected navigations preserve the current URL, rendered title and edited draft. The fixture checks that the hard-coded server-only resolver field is absent from delivered HTML and that the browser never requests the server module. This is headless DOM snapshot evidence. React stream lifecycle, hydration of delayed React boundaries, RSC host compatibility and integrated routing benchmarks have independent gates.

## Generating client and server policies

In `joinbud.routes.json`, set `serverPolicies` to a package-relative file such as `src/access.server.ts` and optionally set `clientPolicies` to `src/hints.client.ts`. Each module exports a `policies` object keyed by stable route ID. Supported fields are `canActivate`, `canActivateChild` and `resolve`. Keep recognition in the shared declaration. Shared guards run before target guards. Duplicate resolver names and unknown policy IDs are errors.

Use the generated routes with `joinbud({routes: true})` in Vite. The native compiler fingerprints both input graphs. Vite imports only the module for the current target. Direct execution without target selection fails closed. A server policy module requires a configured browser `loadData` endpoint. Shared critical resolvers then run on the server and the browser runs its own resolvers after accepting the response. Only transfer data approved by the server's `selectData`. Keep private imports out of shared code. Mark a route requiring a client-only decision before display with `entryEnvironment: 'client'` in the shared declaration so initial SSR rejects it.

The [production fixture](../apps/compiled-routes/verify-policies.mts) checks both bundles, TypeScript, denial of direct document and data requests, a missing endpoint and a generation change after editing only the server policy.
