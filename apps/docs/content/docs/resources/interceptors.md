# Interceptors

An interceptor is a function that wraps every request a client sends: it can change the request on the way out and inspect or replace the response on the way back. Use interceptors for concerns every request shares, such as authentication, error mapping and logging.

## When to use an interceptor

- Every request needs the same header computed at send time, such as an access token.
- You want error responses turned into errors your code can inspect.
- You want to log or time requests.

For a header that never changes, or one you can compute without the request, the client's `headers` option is simpler.

## Writing an interceptor

An interceptor has the type `HttpInterceptor`: it receives the `Request` and `next`, and returns a promise of a `Response`. Call `next(request)` to continue. To change the request, pass on a changed copy:

::example state-http-interceptors#auth

An interceptor can also skip `next` and return a response itself, for example from a local cache, or throw to stop the request.

## Turning error responses into errors

Interceptors run before the client checks the status, so one can throw an error with the status and the body as properties:

::example state-http-interceptors#errors

Your code, or a resource's `error()`, then holds an `HttpError` you can check with `instanceof` and branch on, such as signing in again after a 401.

## Order

Interceptors are listed outermost first. The first one sees the request first and the response last:

::example state-http-interceptors#order

```mermaid
sequenceDiagram
  participant Client
  participant First as first interceptor
  participant Second as second interceptor
  participant Transport as fetch
  Client->>First: request
  First->>Second: next(request)
  Second->>Transport: next(request)
  Transport-->>Second: response
  Second-->>First: response
  First-->>Client: response
```

Put interceptors that must see the final request, such as signing, last. Put interceptors that should see every outcome, such as logging and timing, first.

## Rules the client enforces

- After the last interceptor, the client checks the request's origin again. An interceptor cannot send a request to another host.
- The transport is called with `redirect: 'error'`, whatever the interceptor set.
- If the request's signal is aborted, the request rejects before the transport is called.

## How it relates to the other pieces

- Interceptors are part of one [client](http-client.md). Two clients never share them.
- To read per-user values such as a token, have the interceptor call a function, as `bearer` does, or build the client in a [service](http-services.md) that injects them.

## Pitfalls

- **Reading the response body.** The decoder can only read the body if nothing read it first. Read a `response.clone()`, or throw after reading, as the error interceptor does.
- **Mutating shared state.** An interceptor runs for every request, possibly at the same time. Keep per-request data in the request.
- **Forgetting to return.** An interceptor must return the response from `next`, or a replacement.

## API reference

- [`HttpInterceptor`](/docs/api/http/HttpInterceptor), [`HttpNext`](/docs/api/http/HttpNext)
- [`HttpClientOptions`](/docs/api/http/HttpClientOptions), [`createHttpClient`](/docs/api/http/createHttpClient)
