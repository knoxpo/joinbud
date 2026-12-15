# Creating a resource

A resource loads server data into signals: you describe its parameters and a loader, and it exposes the latest value, a status and an error. It loads again whenever the signals its parameters read change, and cancels the load it no longer needs.

## When to use a resource

- You show data that lives on a server, such as a product list or a user profile.
- The data depends on state that changes, such as a category, a page number or a route parameter.
- You need to show loading, refreshing and error states next to the data.

For writes, use an [action](actions.md). For state the user owns, use a [store](store.md). For data a page cannot render without, a [route resolver](../routing/resolvers.md) may fit better.

## Params and loader

`resource({ params, loader })` takes two functions:

- `params` is synchronous. The signals it reads decide when a new load starts, and its return value is passed to the loader.
- `loader` receives a context with the captured `params`, an `abortSignal` and the one-based `attempt` number, and returns the value or a promise of it.

::example state-resource#create

A new resource is `'idle'` and loads nothing until it has an active owner. Here the `owner` option ties it to a [reactive scope](../signals/scopes.md); in an application, a [service](resource-lifecycle.md#owning-a-resource-from-a-service) usually owns it instead.

Pass the `abortSignal` to your I/O, such as the HTTP client's `signal` option. When a newer load replaces this one, the signal aborts.

## Reading the result

A resource exposes three signals:

| Signal     | Holds                                                                                  |
| ---------- | -------------------------------------------------------------------------------------- |
| `value()`  | The last successful value, or `undefined`. Kept during refresh, error and cancellation |
| `status()` | `'idle'`, `'loading'`, `'refreshing'`, `'success'`, `'error'` or `'cancelled'`         |
| `error()`  | The failure of the most recent load, or `undefined`                                    |

Read them together. Check `value()` first, then use the status to decide what else to show:

::example state-resource#read

## Refetching when signals change

Change any signal that `params` reads and the resource starts a new load. The previous value stays in `value()`, and the status is `'refreshing'` instead of `'loading'`:

::example state-resource#refetch

`params` is a [computed signal](../signals/computed.md) inside the resource, so a change that produces an equal result by `Object.is`, such as setting a number signal to the same number, does not reload. A `params` function that returns a new object, as above, reloads whenever any signal it reads changes.

To load again without a parameter change, call `refresh()`. See [Status and ownership](resource-lifecycle.md).

## How it relates to the other pieces

- `params` can read a [store](store.md) selection, a route parameter or any other signal. See the [overview](index.md#how-they-connect).
- The loader usually calls the [HTTP client](http-client.md), passing on `abortSignal`.
- [Policies](policies.md) add debouncing, retries and caching. [Actions](actions.md) write data and then refresh the resource.

## Pitfalls

- **Async work in `params`.** `params` must be synchronous; only signal reads made while it runs are tracked. Do async work in the loader.
- **Reading signals in the loader.** The loader's reads are not tracked, so changing them does not reload. Read every input in `params` and use the captured value.
- **Hiding the page during refresh.** `value()` is kept while the status is `'refreshing'`, so you can keep the old data on screen and show a small indicator.
- **Expecting a load without an owner.** A resource with no active owner stays `'idle'`. Activate it, give it an `owner`, or call `preload()`.

## API reference

- [`resource`](/docs/api/resource/resource), [`ResourceOptions`](/docs/api/resource/ResourceOptions), [`LoaderContext`](/docs/api/resource/LoaderContext)
- [`Resource`](/docs/api/resource/Resource), [`ResourceStatus`](/docs/api/resource/ResourceStatus)
