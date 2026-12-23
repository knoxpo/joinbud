# Request scopes

A request scope gives each server request its own inactive root injector, owns the request's server I/O and releases both when the response is done.

Create one for every request that renders a page or runs your services: document requests, Server Components requests and API endpoints. It is what keeps one user's services, caches and data out of another user's response.

## Creating a scope

`createRequestScope(signal, providers)` takes the request's abort signal and the providers for request-specific values, such as the signed-in user:

::example streaming#request-scope

The scope has four members:

- `scope.injector` is the request's root injector. Services with `providedIn: 'root'` get one instance per scope. It starts inactive and is never activated, so `onActivate` work and effects do not run on the server.
- `scope.load(run)` starts server I/O owned by the request. `run` receives an abort signal; pass it to your queries and include any asynchronous cleanup in the promise you return.
- `scope.signal` aborts when the client disconnects, the stream fails or the request completes.
- `scope.close()` aborts that signal, waits for every `load` to settle and then disposes the injector. Calling it again returns the same promise.

## Services per request

Request services read request values with `inject`, like any other service. This repository caches carts for the length of one request, and clears the cache when the scope closes:

::example rendering-request-scopes#services

Two requests that run at the same time each build their own repository with their own user. Neither can see the other's cache.

::demo routing-request-scopes Add items to the carts of two open requests: each scope has its own cart, while a module variable mixes both. Start a query and let the client leave: the scope stays in closing until the query has settled, and only then releases its services.

## Closing the scope

When you stream a page, the stream functions close the scope for you once the response ends. See [Rendering to HTML and streaming](streaming.md). For any other response, close it yourself:

::example rendering-request-scopes#handler

If the client disconnects first, the request's signal aborts, the scope closes, and the signal passed to each `load` aborts with it. A `load` started after that is rejected straight away.

## A scope's lifetime

```mermaid
stateDiagram-v2
  [*] --> Open: createRequestScope
  Open --> Open: load
  Open --> Closing: close or request aborts
  Closing --> Closed: loads settle, injector disposed
  Closed --> [*]
```

A scope created with an already aborted signal goes straight to closing.

## How it relates to the other pieces

- The scope's injector is an ordinary root injector. Pass it to `InjectionProvider` to render with it; see [Making client code server-safe](server-safe.md#rendering-with-a-requests-injector).
- `prepareRouteDocument` creates its own root injector per request from `RouteServerOptions.providers`. Route components resolve services from that one. See [Routes and data on the server](routes.md).
- [Injector hierarchy](../dependency-injection/hierarchy.md) explains why each root binds `providedIn: 'root'` services separately.

## Pitfalls

- **Ignoring the abort signal in `load`.** A loader that never observes it keeps the request alive until it settles on its own.
- **Starting work outside `load`.** A plain `fetch` in a service keeps running after the client leaves, and `close()` does not wait for it.
- **Reading request data from globals.** Capture what a service needs through providers, not through module variables or async-local storage set elsewhere.
- **Activating the request injector.** Server rendering needs none of the work in `onActivate`. Activating would start timers, listeners and effects on the server for every request.

## API reference

- [`createRequestScope`](/docs/api/ssr/server/createRequestScope), [`RequestScope`](/docs/api/ssr/server/RequestScope)
- [`injectable`](/docs/api/di/injectable), [`serviceOf`](/docs/api/di/serviceOf), [`token`](/docs/api/di/token), [`createInjector`](/docs/api/di/createInjector), [`Injector`](/docs/api/di/Injector)
