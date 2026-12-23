# Status and ownership

Every resource moves through a small set of statuses, and it only loads while an owner allows it to. This page shows the status lifecycle, the methods that start and stop loads, and how cancellation works.

## When this matters

- You decide what to render for each status, such as a spinner, the old data with an indicator, or an error message.
- You need loading to start and stop with a screen, a service or a server request.
- You call `refresh()`, `preload()` or `cancel()` yourself, and need to know what they return.

## The status lifecycle

```mermaid
stateDiagram-v2
  [*] --> idle
  idle --> loading: first load starts
  loading --> success
  loading --> error
  loading --> cancelled
  success --> refreshing: params change or refresh
  error --> refreshing: next load, value kept
  cancelled --> refreshing: next load, value kept
  error --> loading: next load, no value yet
  cancelled --> loading: next load, no value yet
  refreshing --> success
  refreshing --> error
  refreshing --> cancelled
```

- **`idle`**: nothing has started. A new resource stays here until it is activated or preloaded.
- **`loading`**: a load is running and there is no value yet.
- **`refreshing`**: a load is running and the last good value is still in `value()`.
- **`success`**: the latest load finished. `error()` is `undefined`.
- **`error`**: the latest load failed. `error()` holds the failure and `value()` still holds the last good value, if any.
- **`cancelled`**: the latest load was cancelled before it finished. `value()` is unchanged.

Here is a profile resource that loads, fails after a parameter change and keeps its last value:

::example state-resource-lifecycle#statuses

::demo data-resource-lifecycle Activate the owner, then change the parameter, refresh, cancel or make the server fail. A new parameter aborts the running load, only the latest load publishes a result, and the last good value stays through refreshing, error and cancelled.

## Refresh and preload results

`refresh()` and `preload()` return a promise of a result instead of rejecting when the load fails:

::example state-resource-lifecycle#results

The result is `{ status: 'success', value }`, `{ status: 'error', error }` or `{ status: 'cancelled' }`. A load that a newer one replaced also resolves as `'cancelled'`. A loader that throws an `AbortError` of its own, for example from an upstream timeout, is an `'error'`: only cancelling the resource's own load, or clearing a shared cache, counts as cancelled.

- `refresh()` loads again with the current params, skipping [debounce, throttle and the cache](policies.md). It never joins a load that was already running, so the result reflects the moment you asked. It throws if the resource is not active.
- `preload()` runs one load without activating the resource, so later parameter changes do not reload it. It is meant for the server: see [Resources on the server](server-data.md).

## Ownership and cancellation

A resource only loads while it is active. You can manage that through an owner scope or with the methods directly:

| Method or option | Effect                                                                    |
| ---------------- | ------------------------------------------------------------------------- |
| `owner` option   | Activates with the scope, deactivates with it and disposes with it        |
| `activate()`     | Starts watching `params` and runs the first load                          |
| `deactivate()`   | Stops watching `params` and cancels the running load. Can be reactivated  |
| `cancel()`       | Cancels the running load, but keeps watching `params`                     |
| `dispose()`      | Deactivates for good. Any later `activate`, `refresh` or `preload` throws |

Cancelling aborts the load's `abortSignal`. Pass it on, so the request or timer stops:

::example state-resource-lifecycle#cancel

Even a loader that ignores the signal cannot publish a late result. When a load is replaced, cancelled or disposed, its result and its error are discarded, so an old response never overwrites a newer one.

## Owning a resource from a service

In an application, a [service](../dependency-injection/index.md) creates the resource and ties it to its own lifecycle with `onActivate` and `onDispose`:

::example state-resource-lifecycle#service

The resource loads while the injector that owns the service is active. In React, the `InjectionProvider` activates its injector after the render commits, so a render that React throws away never starts a request. See [Resources in React](resources-in-react.md).

## How it relates to the other pieces

- An `owner` is a [reactive scope](../signals/scopes.md), the same kind of owner effects use.
- A service's `onActivate` and `onDispose` hooks are described in [Lifecycle](../dependency-injection/lifecycle.md).
- The [HTTP client](http-client.md) accepts the `abortSignal` as its `signal` option.

## Pitfalls

- **Calling `refresh()` on an inactive resource.** It throws `Refresh requires an active owner`. Use `preload()` outside an active owner.
- **Treating `'cancelled'` as an error.** It means the result was no longer needed. Usually a newer load is already running.
- **Clearing the screen on `'error'`.** The last good value is still in `value()`. Show it with a message, unless the error means the data is gone.
- **Forgetting to dispose.** A resource created without an `owner` keeps its parameter subscription until you call `deactivate()` or `dispose()`.

## API reference

- [`Resource`](/docs/api/resource/Resource), [`ResourceStatus`](/docs/api/resource/ResourceStatus), [`ResourceResult`](/docs/api/resource/ResourceResult)
- [`ResourceOptions`](/docs/api/resource/ResourceOptions), [`createReactiveScope`](/docs/api/delta/createReactiveScope)
- [`onActivate`](/docs/api/di/onActivate), [`onDispose`](/docs/api/di/onDispose)
