# Actions and mutations

`action(fn)` wraps a write, such as saving a profile or placing an order, in a function that runs exactly once per call and never retries or replays by itself. Resources read; actions write.

## When to use an action

- The user changes data on the server: saves a form, adds to a wishlist, checks out.
- The operation must not run twice by accident, so it should not live in a resource, which can reload at any time.
- You want the caller to choose an idempotency key or cancel the operation.

## Defining an action

`action(execute)` returns an async function with the same input. The handler receives the input and an options object with the caller's `idempotencyKey` and `abortSignal`:

::example state-actions#action

- Each call runs the handler once. If it fails, the promise rejects and nothing runs again.
- If `abortSignal` is already aborted when you call the action, it rejects with an `AbortError` without running the handler. Check the signal again in the handler, or pass it to the [HTTP client](http-client.md), to stop work that is already running.
- The idempotency key is only passed along. Whether two requests with the same key count as one is up to your server. Reuse the key when you retry after a timeout, so the server can tell.

## Refreshing after a write

A resource does not know that an action changed its data. After a successful write, call `refresh()` on the resources that read it:

::example state-actions#refresh

`refresh()` loads with the current params, even when a cached result exists, and replaces a load that is still running. The old value stays visible while the status is `'refreshing'`.

## Optimistic updates

There is no built-in optimistic update. A resource's `value` is read-only, and only its loader sets it. To show a change before the server confirms it, keep the pending change in a [store](store.md) and roll it back if the action fails:

::example state-actions#optimistic

::demo data-optimistic Add products while the server accepts or refuses them. Each one is on screen before the answer, and a refused write removes only its own product, even when others were added in the meantime.

To combine a pending change with loaded data, derive the displayed list with a [computed signal](../signals/computed.md) that reads both the resource's `value()` and the store. Once the action succeeds, refresh the resource and clear the pending entry.

## How it relates to the other pieces

- The handler usually calls the [HTTP client](http-client.md) with `method: 'POST'` or `'PATCH'`, forwarding the key as a header.
- Resources reload by themselves only when their params change. After a write, [refresh them](resource-lifecycle.md#refresh-and-preload-results).
- For form submission with validation and server errors, see [Submitting](../forms/submitting.md). Its submit handler is a good place to call an action.

## Pitfalls

- **Writing from a loader.** A loader can run many times: on activation, on every param change, on refresh and on retry. Keep writes in actions.
- **Rolling back to a stale snapshot.** If other changes happened while the action ran, restoring the whole earlier state loses them. Undo only the change the action made.
- **Retrying without the same key.** A new key makes a repeated request look like a new one to the server.

## API reference

- [`action`](/docs/api/resource/action), [`ActionOptions`](/docs/api/resource/ActionOptions)
- [`Resource`](/docs/api/resource/Resource), [`store`](/docs/api/store/store)
