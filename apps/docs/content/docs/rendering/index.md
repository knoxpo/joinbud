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

```layers What lives where with server-side rendering
# Browser | One root injector per tab, active until the tab closes
- [Hydration](hydration.md): Starts from the values the server rendered with
- [Navigation](../routing/index.md): Runs client guards, then asks the server for route data
- [Active services](client-rendering.md): Timers, listeners and effects run only here
# * Shared code | The same modules on both sides
- [Components and services](server-safe.md): No state in modules, and browser APIs only in onActivate
- [Route paths and components](routes.md#shared-and-server-only-declarations): Guards and resolvers may differ on each side
- [Transfer schema](hydration.md#define-what-may-be-transferred): The only service state that may cross to the browser
# Server | One root injector per request, never activated
- [Request scope](request-scopes.md): Owns the services and the I/O of one request
- [Routes and data](routes.md): Guards and resolvers with access to secrets
- [Streaming](streaming.md): Sends the page while React renders it
```

Start with CSR if search engines and first paint on slow devices do not matter to you. Code that follows the rules in [Making client code server-safe](server-safe.md) can move to SSR later without being rewritten.

## A request's journey

With SSR, the first page load passes through the server once. After that, the browser owns the app and asks the server only for route data:

```steps From the first request to later navigations
# Request injector | The server creates a fresh injector for the request, with the signed-in user and other request values as providers
# Match and guards | The router recognizes the URL, and server guards decide access before any resolver runs. A denial, a missing route or a redirect ends here with a plain response
# Resolvers | They load the data of the page
# Render and stream | React renders the tree and streams it: the shell first, slower Suspense boundaries later
# Transfer | Only the fields you approve are written into the page as JSON. The injector of the request is released when the stream ends
# * Hydrate | The browser restores those values, hydrates the HTML and activates its own root injector
# Later navigations | The browser posts the route plan to the server, which authorizes and resolves it again
```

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
