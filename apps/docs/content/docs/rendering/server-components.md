# React Server Components

Server Components can read request services, such as the signed-in user, from the request scope and pass only the result to client components.

Joinbud's support is small and deliberate: one function, `resolveRequestService`, and `bindRequestStream` for the Flight response. The bundler setup, the Flight encoding and the client router come from your host, for example `@vitejs/plugin-rsc`. Use this page if you already run React Server Components and want them to use the same request services as the rest of your app.

## Reading a request service

`@joinbud/ssr/rsc` is exported only under the `react-server` package condition. A browser bundle that imports it fails to build, so server code cannot reach the browser by accident. `resolveRequestService(scope, key)` resolves a service from the request scope; it throws if the request has already been aborted:

::example rsc#principal

Decide on the server and pass the decision, not the private value. Here the toolbar receives `canEdit`; the principal never leaves the server.

## Streaming the Flight response

Create a [request scope](request-scopes.md) for each Flight request, as for a document request, and bind the Flight stream to it. The scope closes, and its injector is disposed, when the stream ends, fails or the client leaves:

::example streaming#bind-stream

## How it relates to the other pieces

- Authorize both the document request and every Flight request. Each one is a separate HTTP request with its own scope.
- Client components still hydrate from transferred state. See [Transferring state and hydration](hydration.md).
- `@joinbud/router` has no Server Components integration: route documents are rendered with `RouterProvider` as in [Routes and data on the server](routes.md).

## Pitfalls

- **Importing `@joinbud/ssr/rsc` from shared code.** The import fails outside the `react-server` condition. Keep it in server component modules.
- **Passing the service itself to a client component.** Props of client components are serialized into the Flight response. Pass plain, minimal values.
- **Resolving after the request ended.** A late call throws the request's abort reason. Resolve services while the component renders.

## API reference

- [`resolveRequestService`](/docs/api/ssr/rsc/resolveRequestService), [`bindRequestStream`](/docs/api/ssr/server/bindRequestStream)
- [`createRequestScope`](/docs/api/ssr/server/createRequestScope), [`RequestScope`](/docs/api/ssr/server/RequestScope)
