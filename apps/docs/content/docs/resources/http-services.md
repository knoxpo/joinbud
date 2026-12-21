# HTTP as a service

Provide the HTTP client through dependency injection, so feature services inject it instead of importing a global one, tests replace it with a fake, and each server request builds its own. The client keeps no global state, so this is the only wiring it needs.

## When to use this

- Several services talk to the same API and should share one configured client.
- Tests should run without a network and check the requests a service makes.
- A server renders for many users at once, and each request needs its own headers.

## Providing the client

Wrap `createHttpClient` in a service. Configuration such as the base URL comes from a [token](../dependency-injection/tokens-and-services.md), and feature services inject the client:

::example state-http-services#service

With `providedIn: 'root'`, each root injector builds one client: one for the browser app, and one for each server request.

## Faking the client in tests

Provide a fake under the client's key in a fresh root. The fake can call the decoder with a real `Response`, so your validation runs in the test too:

::example state-http-services#fake

Other ways to fake the transport:

- Pass a fake `fetch` to `createHttpClient`, as the examples on [HTTP requests](http-client.md#creating-a-client) do, to test interceptors and URL handling as well.
- Provide a different base URL token that points at a local test server.

[Testing](../dependency-injection/testing.md) covers `override` and lifecycle control.

## On the server

Each server request gets its own root injector, so a root service is already per request. Build the client from that request's values, such as its URL and cookie:

::example state-http-services#server

Two users' requests then never share headers or interceptors. In a real server, create the injector through a request scope, which also cancels work when the client disconnects. See [Request scopes](../rendering/index.md).

## How it relates to the other pieces

- [Resources](resource.md) and [actions](actions.md) in feature services use the injected client.
- [Interceptors](interceptors.md) can read per-request values from services the client's factory injects.
- The same service runs in the browser and on the server; only the providers differ.

## Pitfalls

- **A module-level client.** A client exported from a module shares its headers and interceptors with every test and every request.
- **Reading cookies from global state on the server.** Capture the incoming request in the request's injector instead.
- **A fake that skips the decoder.** Return the decoder's result, so the test also checks that your validation accepts real payloads.

## API reference

- [`createHttpClient`](/docs/api/http/createHttpClient), [`HttpClient`](/docs/api/http/HttpClient), [`HttpClientOptions`](/docs/api/http/HttpClientOptions)
- [`injectable`](/docs/api/di/injectable), [`serviceOf`](/docs/api/di/serviceOf), [`token`](/docs/api/di/token), [`inject`](/docs/api/di/inject), [`createInjector`](/docs/api/di/createInjector)
