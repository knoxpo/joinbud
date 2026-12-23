# Policies and caching

A resource's optional `policy` controls when loads start, how often a failed load is retried, and whether results are shared through a cache you own. Without a policy, a resource loads at once, tries once and shares nothing.

## When to use a policy

- **Debounce** a resource whose params follow typing, such as search suggestions.
- **Throttle** one whose params change in bursts, such as a map that pans.
- **Retry** a read from a service that fails now and then.
- **Cache** data that several resources read, or that the user returns to, such as product details.

## The options

| Option         | Effect                                                                               |
| -------------- | ------------------------------------------------------------------------------------ |
| `debounceMs`   | Wait until params have stopped changing for this long before loading                 |
| `throttleMs`   | Leave at least this long between the starts of two loads                             |
| `maxAttempts`  | Total attempts including the first. Default 1, at most 16                            |
| `retryDelayMs` | A function from the failed attempt number to the wait before the next attempt        |
| `cache`        | `{ scope, key, maxAgeMs }`: share results through a cache from `createResourceCache` |

Durations are whole milliseconds. A negative or fractional value, or `maxAttempts` outside 1 to 16, throws when you create the resource.

::demo data-resource-policies Type quickly with each policy on and off and compare the parameter changes with the loader calls. Debounce loads only the text you stop at, the cache answers a repeated search without a call, and a retry hides a first failure at the cost of another call.

## Debounce and throttle

With `debounceMs`, each parameter change restarts the wait, so only the last value is loaded:

::example state-resource-policies#debounce

Debounce and throttle apply to loads started by activation and by parameter changes, including the first load. `refresh()` and `preload()` start at once. While a debounced load waits, the status is already `'loading'` or `'refreshing'`.

## Retries

`maxAttempts` counts every attempt, including the first. The loader's `attempt` tells it which one is running, and `retryDelayMs` decides the wait after each failure:

::example state-resource-policies#retry

The status stays `'loading'` or `'refreshing'` across attempts; only the last failure reaches `error()`. Cancelling the load also cancels a pending retry wait. Retry only reads: a loader must be safe to run more than once.

## Caching

Caching is opt-in, and a cache is an object you create and pass in. Only resources given the same cache instance share results:

::example state-resource-policies#cache

- `scope` is the cache from `createResourceCache(maxEntries)`. The default size is 128 entries.
- `key` turns params into a string. Namespace it, as in `product/${id}`, so different kinds of data never collide.
- `maxAgeMs` is how long a completed result is reused. With `0`, only loads that overlap in time share one request.

When two resources ask for the same key while it is loading, they share one load. If every resource that wanted it is cancelled, the shared load is aborted too. A failed load is not cached. `refresh()` ignores the cached entry, completed or still loading, and starts a new load whose result replaces it. Resources already waiting on the earlier load still receive its result.

When the cache is full, the oldest completed entry is evicted. If every entry is still loading, a load with a new key fails with `Resource cache capacity reached`. `cache.clear()` evicts every entry and aborts the loads in progress.

## How it relates to the other pieces

- Policies change when the loader runs, not what it does. The [status lifecycle](resource-lifecycle.md) is the same with or without them.
- Create a cache in the [service](store-services.md) or request that owns the resources, and clear it in `onDispose`.
- On the server, use one cache per request, never one per process, so one user's data cannot reach another. See [Request scopes](../rendering/request-scopes.md).

## Pitfalls

- **A module-level cache.** It is shared by every user of the process. Create caches per application instance or per request.
- **Keys that leave out a param.** Two different reads would share one result. Include every param that changes the response.
- **Retrying writes.** Policies are for reads. A write belongs in an [action](actions.md), which never retries.
- **Expecting debounce on `refresh()`.** Manual refresh always starts at once.

## API reference

- [`ResourcePolicy`](/docs/api/resource/ResourcePolicy), [`CachePolicy`](/docs/api/resource/CachePolicy)
- [`createResourceCache`](/docs/api/resource/createResourceCache), [`ResourceCache`](/docs/api/resource/ResourceCache)
- [`LoaderContext`](/docs/api/resource/LoaderContext)
