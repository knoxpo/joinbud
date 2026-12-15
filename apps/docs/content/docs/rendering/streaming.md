# Rendering to HTML and streaming

The stream functions render a React tree to HTML for one request and keep its request scope alive until the last byte is sent or the client leaves.

Streaming sends the page as React renders it. The browser gets the shell, such as the header and the product's name, straight away, and slower parts arrive later in the same response. Use it for every server-rendered document; there is no separate render-to-string function in `@joinbud/ssr`.

## The document

Render the whole HTML document as a React tree. The browser entry script is an ordinary module script element:

::example rendering-document#document

## Suspense boundaries

Wrap slow parts in `Suspense`. React sends the fallback with the shell, then streams the real content and a small inline script that swaps it in when its data is ready:

::example rendering-document#suspense

Start the slow work before rendering, through `scope.load`, and pass the promise down. Components read it with React's `use`.

## On Bun and other Web Streams hosts

`renderRequestStream(scope, element, onError)` uses React's Web Streams renderer and returns a `ReadableStream`. Return it as the response body:

::example rendering-document#handler

The scope stays open until the stream ends, fails or is cancelled, or the request aborts. Then the stream function closes it, which aborts unfinished loads and disposes the request's injector. You do not call `scope.close()` yourself. Once the last byte is delivered the response finishes at once; it does not wait for a load that ignores its abort signal, and an error thrown while the scope closes is logged.

The shorter checkout example shows the same function with a service read through `scope.load`:

::example streaming#web-stream

## On Node

`pipeRequest(scope, element, writable, onError)` uses React's pipeable renderer and pipes into a Node writable, such as an `http.ServerResponse`. It resolves once the writable finishes and the scope is closed. Node requests have no abort signal, so connect the response's `close` event to an `AbortController` and pass its signal to `createRequestScope`:

::example streaming#node-stream

## Errors

Both functions take an optional `onError` callback. If a component throws before the shell is ready, `renderRequestStream` rejects and `pipeRequest` rejects and destroys the writable; send an error page instead. If a component inside a Suspense boundary throws after the shell was sent, React switches that boundary to client rendering. `onError` receives the error, and the scope stays open until the rest of the stream is delivered. Without an `onError`, React logs the error itself.

## Other streams

`bindRequestStream(scope, stream)` ties any other Web Stream to the request's lifetime, for example a [React Server Components](server-components.md) Flight response:

::example streaming#bind-stream

## How it relates to the other pieces

- The scope comes from [Request scopes](request-scopes.md).
- To hydrate, the page also needs the state the server rendered with. [Transferring state and hydration](hydration.md) shows how to put it in the document.
- To render routes, give `RouterProvider` the navigation from `prepareRouteDocument`. See [Routes and data on the server](routes.md).

## Pitfalls

- **Awaiting everything before rendering.** The page then waits for its slowest query. Await only what the shell needs and pass the rest as promises inside Suspense boundaries.
- **Closing the scope yourself while streaming.** It aborts the render. Let the stream function close it.
- **No `bootstrapScripts` option.** The stream functions pass no options to React apart from the abort signal and `onError`. Put your module script in the document tree, as above.
- **Content-Security-Policy nonces.** React's inline scripts for late boundaries cannot be given a nonce through these functions, so a strict `script-src` policy blocks them.

## API reference

- [`renderRequestStream`](/docs/api/ssr/server/renderRequestStream), [`bindRequestStream`](/docs/api/ssr/server/bindRequestStream), [`pipeRequest`](/docs/api/ssr/node/pipeRequest)
- [`createRequestScope`](/docs/api/ssr/server/createRequestScope), [`RequestScope`](/docs/api/ssr/server/RequestScope)
