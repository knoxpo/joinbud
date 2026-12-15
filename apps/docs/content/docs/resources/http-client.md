# HTTP requests

`createHttpClient` creates a small fetch client for one origin, where every request names a decoder that turns the response into a typed value. It keeps no global state, rejects error statuses before decoding, and cancels with the standard `AbortSignal`.

## When to use the client

- A resource's loader or an action's handler talks to your API.
- You want every response checked before your code trusts its type.
- You need default headers, [interceptors](interceptors.md) or a swappable transport for tests and servers.

The client is optional. A loader can call `fetch` or any other library, as long as it passes on the `abortSignal`.

## Creating a client

`createHttpClient(options)` takes:

| Option         | Purpose                                                              |
| -------------- | -------------------------------------------------------------------- |
| `baseUrl`      | The absolute origin and path that request paths resolve against      |
| `headers`      | A function returning default headers, called again for every request |
| `interceptors` | Functions that wrap every request, outermost first                   |
| `fetch`        | The transport. Defaults to the global `fetch`; pass a fake in tests  |

This example's `fetch` is an in-memory fake, so it runs without a network:

::example state-http#client

## Typed responses

`client.request(path, options)` takes standard `fetch` options plus a required `decode` function. The decoder receives the `Response`, with its body unread, and returns the value or a promise of it. Its return type becomes the request's type:

::example state-http#get

Casting `response.json()` to a type checks nothing. Validate the fields, as `decodeUser` does, or call a schema library in the decoder.

## Sending data

Everything except `decode` is a standard `RequestInit` field, such as `method`, `body` and `headers`:

::example state-http#post

Headers you pass to a request are merged over the client's default headers, so a request can override one default without repeating the others.

## Errors

A request rejects in four cases:

- **The response status is outside 200–299.** The client throws an `Error` with a message such as `HTTP 404 GET /api/users/9`, and the decoder never runs.
- **The decoder throws**, for example because the payload has the wrong shape.
- **The transport fails**, for example on a network error.
- **The request is cancelled.** See below.

::example state-http#errors

The status error carries only a message, without the status or the body as properties. To branch on the status, add an [error interceptor](interceptors.md#turning-error-responses-into-errors) that throws your own error type. Inside a resource, a rejection becomes the resource's `error()` with the status `'error'`.

## Cancellation

Pass an `AbortSignal` as the `signal` option. Aborting rejects the request with an `AbortError`, and the decoder does not run. In a resource's loader, pass the loader's `abortSignal`, so a superseded load also cancels its request:

::example state-http#cancel

A signal that is already aborted rejects before the transport is called.

## URL rules

Paths resolve against `baseUrl` the way `new URL(path, baseUrl)` does:

::example state-http#paths

- End `baseUrl` with a slash, and write paths without a leading slash, so they stay under the base path.
- Every target must have the client's origin. A full URL to another host throws before any request.
- Redirects are rejected, so a response cannot silently send the request elsewhere.

## How it relates to the other pieces

- A [resource](resource.md) calls the client in its loader and passes on `abortSignal`.
- An [action](actions.md) calls it to write, and can forward its idempotency key as a header.
- Provide the client as a [service](http-services.md), so tests and server requests can each have their own.

## Pitfalls

- **A leading slash.** `'/users'` drops the base path. Write `'users'`.
- **Skipping validation.** A decoder that only casts gives you a type that the data may not match.
- **Expecting redirects to work.** The client rejects redirects. Point it at the final URL.
- **Reading the body twice.** The decoder gets the body once. If an interceptor reads it, it must pass a fresh `Response` on.

## API reference

- [`createHttpClient`](/docs/api/http/createHttpClient), [`HttpClientOptions`](/docs/api/http/HttpClientOptions)
- [`HttpClient`](/docs/api/http/HttpClient), [`HttpOptions`](/docs/api/http/HttpOptions)
