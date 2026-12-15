# Rendering

A Joinbud app can render only in the browser, or render each request on the server first and then hydrate the same page in the browser.

The core packages do not care where they run. Signals, injectors and the router work the same in the browser, in Bun or in Node. What changes between the two modes is who owns the root injector, when services start their work, and how the browser picks up what the server already did.

## Two ways to render

**Client-side rendering (CSR)** sends an empty HTML page and a script. The script creates the app, loads the first page's data and renders it. **Server-side rendering (SSR)** runs guards, resolvers and React on the server for each request, streams the HTML, and sends approved state with it, so the browser can hydrate the page instead of building it again.

|                      | Client-side rendering                                        | Server-side rendering                                                                           |
| -------------------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| Where code runs      | Only in the browser                                          | On the server for the first page, then in the browser                                           |
| First paint          | After the script loads and the first page's resolvers finish | As soon as the server streams the shell                                                         |
| Data loading         | Resolvers call your public API from the browser              | Resolvers run on the server, with access to secrets; the browser reuses the selected data       |
| Root injector        | One per tab, created and activated by your entry script      | One per request, never activated; one per tab after hydration                                   |
| What you must change | Nothing                                                      | No module-level state, browser APIs only in `onActivate`, a transfer schema, and a server entry |
| Packages             | `@joinbud/router`, `@joinbud/react`                          | Also `@joinbud/ssr` and `@joinbud/router/server`                                                |

Start with CSR if search engines and first paint on slow devices do not matter to you. Code that follows the rules in [Making client code server-safe](server-safe.md) can move to SSR later without being rewritten.

## A request's journey

With SSR, the first page load passes through the server once. After that, the browser owns the app and asks the server only for route data:

```mermaid
flowchart TD
  Request["GET /products/desk-lamp"] --> Scope["Request injector"]
  Scope --> Match["Route match"]
  Match --> Guards["Server guards"]
  Guards --> Resolvers["Server resolvers"]
  Resolvers --> Stream["Render and stream HTML"]
  Stream --> Transfer["Transfer state in the page"]
  Transfer --> Hydrate["Browser hydrates"]
  Hydrate --> Navigate["Client navigation"]
  Navigate -->|POST route data| Guards
```

1. The server creates a fresh injector for the request, with the signed-in user and other request values as providers.
2. The router recognizes the URL. Server guards decide access before any resolver runs. A denial, a missing route or a redirect ends here with a plain response.
3. Resolvers load the page's data. React renders the tree and streams it: the shell first, slower Suspense boundaries later.
4. Only the fields you approve are written into the page as JSON. The request's injector is released when the stream ends.
5. The browser restores those values, hydrates the HTML and activates its own root injector. Later navigations post the route plan to the server, which authorizes and resolves it again.

## Pages in this section

Client rendering:

- [Rendering in the browser](client-rendering.md): mounting an app with a root injector, a navigation and `RouterProvider`.
- [Making client code server-safe](server-safe.md): module state, browser APIs and effects, and how injector scopes fix each of them.

Server rendering:

- [Request scopes](request-scopes.md): a fresh, inactive injector per request, and server I/O that stops when the client leaves.
- [Rendering to HTML and streaming](streaming.md): the document, Suspense, and the Bun and Node stream functions.
- [Transferring state and hydration](hydration.md): sending approved values to the browser and hydrating from them.
- [Routes and data on the server](routes.md): guarded documents, route data in the page and later data requests.
- [React Server Components](server-components.md): reading request services from a server component.

## Routes on the server

`@joinbud/router/server` runs your routes' guards and resolvers for each request before any HTML renders. `prepareRouteDocument` returns either a `Response` (403, 404 or 307) or a prepared document to render, and `handleRouteData` answers the browser's later navigations. [Routes and data on the server](routes.md) walks through both, and [Resolvers and route data](../routing/resolvers.md#data-from-the-server) shows the request flow.

## Deploying

`joinbud package --target bun` stages a server for a client-rendered build: it serves the built files and answers other HTML requests with `index.html`. It does not render on the server. For SSR, write your own server entry with the functions in this section, as in [Rendering to HTML and streaming](streaming.md).

## API reference

- [`createRequestScope`](/docs/api/ssr/server/createRequestScope), [`RequestScope`](/docs/api/ssr/server/RequestScope), [`renderRequestStream`](/docs/api/ssr/server/renderRequestStream), [`bindRequestStream`](/docs/api/ssr/server/bindRequestStream), [`pipeRequest`](/docs/api/ssr/node/pipeRequest)
- [`createTransferWriter`](/docs/api/ssr/createTransferWriter), [`createHydrationRegistry`](/docs/api/ssr/createHydrationRegistry), [`resolveRequestService`](/docs/api/ssr/rsc/resolveRequestService)
- [`prepareRouteDocument`](/docs/api/router/server/prepareRouteDocument), [`handleRouteData`](/docs/api/router/server/handleRouteData), [`readRouteTransfer`](/docs/api/router/readRouteTransfer), [`createRouteDataLoader`](/docs/api/router/createRouteDataLoader)
