# Typed routes and handlers

`@joinbud/native-api` lets you declare an operation once, with its input and output types, and call it through a generated client. The same declaration works when the handler runs inside the desktop app and when it runs behind [the HTTP server](server.md). It has no dependency on the rest of JoinBud and none on GPUI.

## Declare, handle, call

A route is a declaration: an ID, where it may be called, and schemas for input and output. A handler is the implementation. A registry holds handlers. A client turns routes into typed methods.

::example native-api

Schemas follow Standard Schema v1, so Zod, Valibot and ArkType validators work directly. Input is validated before the handler runs and output after it returns. Both cross the boundary as plain JSON values.

## Results instead of exceptions

A client method never throws for a failed call. It resolves to one of:

```ts
{ ok: true, value: Output }
{ ok: false, error: { code: ApiErrorCode, message: string } }
```

| Code                | When                                                                             |
| ------------------- | -------------------------------------------------------------------------------- |
| `NOT_FOUND`         | No handler for the route on this transport                                       |
| `INVALID_INPUT`     | Input failed its schema, or is not JSON                                          |
| `UNAUTHORIZED`      | The route needs a permission and no credential was sent                          |
| `FORBIDDEN`         | The credential does not grant the permission                                     |
| `CANCELLED`         | The caller's `signal` was aborted                                                |
| `DEADLINE_EXCEEDED` | `timeoutMs` elapsed                                                              |
| `UNAVAILABLE`       | The server could not be reached, was at capacity, or replied with something else |
| `INTERNAL`          | The handler threw an unexpected error or returned invalid output                 |

A handler reports an expected failure by throwing `NativeApiError` with one of these codes. Any other exception becomes `INTERNAL`, and its message is not sent to the caller.

## Where a route may run

| `exposure` | In-process (`createLocalTransport`) | Over HTTP   |
| ---------- | ----------------------------------- | ----------- |
| `portable` | Available                           | Available   |
| `local`    | Available                           | `NOT_FOUND` |
| `server`   | `NOT_FOUND`                         | Available   |

::demo native-api Change the route, the caller and the handler, and compare the results of the same call in the same process and over HTTP. Checks run in a fixed order: exposure, then permission, then input, then the handler. An unexpected error becomes INTERNAL without its message.

Put the implementation of a `server` route in a `*.server.ts` file. The desktop app imports only the route declaration; [analysis](compatibility.md) fails if it reaches the implementation.

## Permissions

Give a route a `permission` and give the registry an `authorize` function. The caller passes a credential as `authorization` in the second argument of a client method. The registry calls `authorize` with the credential and the permission; only a result of exactly `true` grants access. A route with a permission and no `authorize` function is always denied.

## Timeouts and cancellation

Client methods take `{ signal, timeoutMs, authorization }` as a second argument. `timeoutMs` is 1 to 300,000. The handler receives an `AbortSignal` in its context; pass it to `fetch` and other async work so a cancelled call stops promptly.

A local caller gets its result as soon as the call is cancelled, even if the handler is still unwinding. A handler that ignores the signal keeps running until it finishes on its own. Nothing terminates it.

## Per-request services

`createScope` on the registry runs for each call and returns the services the handler receives as `ctx.services`, with an optional cleanup function. Cleanup runs once, after the handler settles, including after cancellation.

## Replacing handlers at run time

`createRegistrySlot` holds a registry that can be swapped atomically. Calls already running keep the handler and scope they started with. New calls use the replacement.

## Calling over HTTP

`createHttpTransport(origin)` posts JSON to `/api/<route-id>` and reads the same result envelope. The origin must be HTTPS, or plain HTTP on a loopback IP address such as `http://127.0.0.1:3000`. `http://localhost` is rejected, because a name can be made to resolve elsewhere. Redirects are treated as failures.

## API reference

- [`defineRoute`](/docs/api/native-api/defineRoute), [`defineHandler`](/docs/api/native-api/defineHandler), [`createRegistry`](/docs/api/native-api/createRegistry), [`createRegistrySlot`](/docs/api/native-api/createRegistrySlot), [`NativeApiError`](/docs/api/native-api/NativeApiError)
- [`createClient`](/docs/api/native-api/createClient), [`createLocalTransport`](/docs/api/native-api/createLocalTransport), [`createHttpTransport`](/docs/api/native-api/createHttpTransport)
- [`ApiResult`](/docs/api/native-api/ApiResult), [`ApiErrorCode`](/docs/api/native-api/ApiErrorCode), [`RequestOptions`](/docs/api/native-api/RequestOptions), [`RequestContext`](/docs/api/native-api/RequestContext), [`RegistryOptions`](/docs/api/native-api/RegistryOptions)
