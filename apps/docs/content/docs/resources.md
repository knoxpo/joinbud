# Resources and state

This page covers the packages that load and hold application data:

- `@joinbud/resource` for cancellable async reads and explicit mutations
- `@joinbud/store` for structured stores, reactive maps and reactive sets
- `@joinbud/http` for a request-scoped HTTP client
- `@joinbud/interop` for converting between signals and Observables

All of them are built on [signals](signals/index.md) and follow the same ownership rules as [services](dependency-injection/index.md): nothing starts external work until its owner is active.

A typical screen loads data in a service and shows it from a component. The component reads the resource's `value` and `status` like any other signal. Without React, you activate the service's owner yourself and read the same signals:

::tabs React=resources#react | Without React=resources#ownership

The rest of this page shows how that service is built, and the tools for holding and changing state once it has loaded.

## Resources

`resource({ params, loader })` describes a read. `params` is a synchronous function whose signal reads decide when a new load is needed. `loader` receives a context with the captured `params`, an `abortSignal` and the one-based `attempt` number, and returns a promise.

The product service behind the component above keeps the selected product id in a signal and passes it as `params`, so selecting another product loads it:

::example resources#resource

A resource exposes its state as signals:

| Member     | Meaning                                                                        |
| ---------- | ------------------------------------------------------------------------------ |
| `value()`  | The last successful value, kept during refresh, error or cancellation          |
| `status()` | `'idle'`, `'loading'`, `'refreshing'`, `'success'`, `'error'` or `'cancelled'` |
| `error()`  | The failure from the most recent run                                           |

The first load reports `loading`. Later loads keep the previous value and report `refreshing`. Render the status and error alongside the value instead of replacing the page while new data arrives.

### Ownership

A resource does nothing until it has an active owner. Inside a service, start it in `onActivate` and release it in `onDispose`, as the product service does. In React, the `InjectionProvider` activates its services after the render commits. Outside React, you control this yourself, as the Without React tab at the top of this page shows.

You can also pass an `owner` reactive scope in the options. `activate()` starts observing parameters, `deactivate()` stops and cancels pending work, `refresh()` forces a fresh read, `cancel()` cancels the current run and `dispose()` releases everything. `preload()` performs one authorized read without continuous observation, which is useful on the server.

A parameter change, refresh, cancellation or disposal supersedes the running load and aborts its signal. Pass `abortSignal` to your I/O. Even a loader that ignores it cannot publish a late result: superseded results are discarded.

### Policies

The optional `policy` controls timing and caching:

| Option         | Effect                                                              |
| -------------- | ------------------------------------------------------------------- |
| `debounceMs`   | Wait this long after the last parameter change before loading       |
| `throttleMs`   | Minimum interval between parameter-driven loads                     |
| `maxAttempts`  | Total attempts including the first, default 1, at most 16           |
| `retryDelayMs` | Backoff between failed attempts                                     |
| `cache`        | `{ scope, key, maxAgeMs }` to share results through a cache you own |

Caching is explicit. Create a cache with `createResourceCache(maxEntries)` and pass it, a namespaced key function and a maximum age, as the product service does with `product/${id}` keys. Only resources given the same cache instance share results, so use separate caches for separate server requests or security domains. A `maxAgeMs` of zero still shares loads that overlap. `cache.clear()` evicts values and aborts loads in progress. When every slot is in use, a load with a new key fails with an error.

### Actions

Resources are for reads. For writes, wrap the operation in `action(fn)`. An action runs exactly once per call, never retries or replays automatically, and forwards an optional `idempotencyKey` and `abortSignal` from the caller to your handler:

::example resources#action

Whether repeated requests may be deduplicated is up to your server.

## Stores

`store(initial)` holds a structured object as an immutable snapshot. `state()` returns the current shallow-frozen state, `patch({ ... })` publishes changed top-level keys as one snapshot and keeps references for unchanged keys, `select(fn)` derives a cached selection and `action(fn)` runs a synchronous update inside a notification batch.

::example resources#store

`reactiveMap()` and `reactiveSet()` are collections whose reads are tracked individually. `map.get(key)` and `map.has(key)` track one key; `size`, `keys` and `entries` are separate signals, so a value update does not notify code that only reads the key list. Use them for normalized records keyed by ID.

::example resources#collections

Create stores and collections per owner. On the server, that means per request.

## HTTP client

`createHttpClient({ baseUrl, headers, interceptors, fetch })` creates an isolated client with no global state. `client.request(path, { decode, ...init })` sends a standard `Request`:

- Every call supplies a `decode` function. Unsuccessful HTTP statuses reject before decoding.
- Targets must share the client's origin, and redirects are rejected.
- Interceptors run in registration order on the way out and unwind around the response.
- Cancel with the standard `signal` request option, for example a resource's `abortSignal`.
- Pass `fetch` to use a server adapter or a test double.

The product service uses one client, and validates each product before returning it:

::example resources#http

## Observables

`@joinbud/interop` bridges signals and Observable-style streams without depending on RxJS:

- `toSignal(observable, { owner, initialValue })` subscribes while the owner is active and exposes the latest value, plus `status` and `error` signals.
- `toObservable(signal, { owner })` emits the current value on each activation, then settled updates, and completes when the owner is disposed.
- `toRxObservable` from `@joinbud/interop/rxjs` returns a real RxJS Observable, so you can use pipeable operators. RxJS is an optional peer dependency: install `rxjs` 7.8.2 or a later 7.x release to use this entry point.

::example observable#convert

## API reference

- [`resource`](/docs/api/resource/resource), [`Resource`](/docs/api/resource/Resource), [`ResourceOptions`](/docs/api/resource/ResourceOptions), [`ResourcePolicy`](/docs/api/resource/ResourcePolicy)
- [`createResourceCache`](/docs/api/resource/createResourceCache), [`CachePolicy`](/docs/api/resource/CachePolicy), [`action`](/docs/api/resource/action)
- [`store`](/docs/api/store/store), [`reactiveMap`](/docs/api/store/reactiveMap), [`reactiveSet`](/docs/api/store/reactiveSet)
- [`createHttpClient`](/docs/api/http/createHttpClient), [`HttpClientOptions`](/docs/api/http/HttpClientOptions), [`HttpInterceptor`](/docs/api/http/HttpInterceptor)
- [`toSignal`](/docs/api/interop/toSignal), [`toObservable`](/docs/api/interop/toObservable), [`toRxObservable`](/docs/api/interop/rxjs/toRxObservable)
