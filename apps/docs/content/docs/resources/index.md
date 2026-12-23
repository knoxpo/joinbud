# State and data

Joinbud splits application data into client state you own, held in stores, and server data you fetch, held in resources and loaded with the HTTP client. All three are built on [signals](../signals/index.md), so components, computed values and effects read them the same way.

## The three pieces

| Piece           | Package             | Holds                                                    | Changed by                          |
| --------------- | ------------------- | -------------------------------------------------------- | ----------------------------------- |
| **Store**       | `@joinbud/store`    | Client state you own: a cart, filters, a wizard step     | Your code, with `patch` and actions |
| **Resource**    | `@joinbud/resource` | Server data you fetch, with its loading and error states | Its loader, when its params change  |
| **HTTP client** | `@joinbud/http`     | Nothing. It sends requests and decodes responses         | Not applicable                      |

- A **store** is the source of truth for its data. Nothing outside your app knows about it, and it never goes stale.
- A **resource** is a copy of data that lives somewhere else. It tracks whether that copy is loading, current, failed or cancelled, and loads it again when its inputs change.
- The **HTTP client** does the fetching. A resource's loader usually calls it, and so does an [action](actions.md) that writes data back.

## How they connect

A store publishes its state as signals. A resource reads signals in its `params` function, so a change in the store starts a new load. The loader calls the HTTP client, which talks to the server. The result comes back as the resource's `value` and `status` signals.

```layers From the screen to the server
# Components, computed values and effects | Read signals, and never fetch by themselves
# * Signals | Every piece of state is read the same way
- [Selections](selecting.md): Values derived from a store, which notify only when their own result changes
- [Status, value and error](resource-lifecycle.md): What a resource says about its copy of the server data
# State | What your application holds
- [Store](store.md): Client state you own, changed by your code
- [Maps and sets](collections.md): Records tracked one key at a time
- [Resource](resource.md): A copy of server data, loaded again when its params change
# Requests | How data reaches the server and comes back
- [Loader](resource.md): The read of a resource, cancelled when it is no longer needed
- [Action](actions.md): One write, which never repeats by itself
- [Policies](policies.md): When a read starts, how often it is retried and what is shared
# HTTP client | Optional: any code that returns a promise can take its place
- [Interceptors](interceptors.md): Wrap every request, for tokens, errors and logging
- [Decoder](http-client.md): Turns a successful response into a checked, typed value
- [Transport](http-client.md): The global fetch, or a fake in tests
```

Here is a catalogue service that uses all three. The filters live in a store, the product list is a resource that reads them, and the loader fetches through the HTTP client:

::example state-overview#connect

Calling `filters.patch({ query: 'lamp' })` changes the store, the resource sees new params and loads the new list, and the old list stays visible while the status is `'refreshing'`.

## Which one do I need?

Ask where the data comes from and who may change it:

- **The user creates or edits it, and the server does not have it yet**, such as filters, a cart before checkout, a selected tab or a draft: use a [store](store.md). For a single value, a plain [signal](../signals/writable.md) is enough. For an editable form with validation, use [forms](../forms/index.md).
- **The server has it, and you show a copy**, such as a product list or a user profile: use a [resource](resource.md). Don't copy the loaded value into a store; read `value()` where you need it.
- **You send a change to the server**, such as saving a profile or placing an order: use an [action](actions.md), then refresh the resources that read that data.
- **You need many records by id**, such as products in a normalized cache you fill yourself: use a [reactive map](collections.md).
- **You make a request outside any resource or action**, such as in a server handler: call the [HTTP client](http-client.md) directly.
- **The data arrives as a stream**, such as a WebSocket or an RxJS pipeline: convert it with [`toSignal`](../signals/observables.md).

## Stores

`store(initial)` holds one plain object as frozen snapshots. `patch` publishes changed top-level keys, `select` derives cached values and `action` batches several patches into one notification. `reactiveMap` and `reactiveSet` track each key or member separately. Wrap a store in a [service](../dependency-injection/index.md) to decide whether it is shared by the whole app or created per screen.

- [Defining a store](store.md): state, derived values, actions and immutable updates.
- [Selecting state](selecting.md): `select`, custom equality and reading selections in React.
- [Reactive maps and sets](collections.md): normalized records keyed by id.
- [Stores as services](store-services.md): app-wide or per-screen stores, saving state and the store's lifecycle.
- [Testing stores](testing-stores.md): plain unit tests, fakes and notification counts.

## Resources

`resource({ params, loader })` describes a read. It exposes `value`, `status` and `error` signals and does nothing until it is activated. The product service below keeps the selected product id in a signal and loads it through the HTTP client and a cache:

::example resources#resource

In React, a component resolves the service and reads its signals. Without React, you activate the service's owner yourself:

::tabs React=resources#react | Without React=resources#ownership

### Ownership

A resource only loads while an owner says it may. Pass an `owner` reactive scope, or call `activate()` from a service's `onActivate` hook as the product service does. That is what keeps a render that React throws away, or a server render, from starting requests. A parameter change, `cancel()`, `deactivate()` or `dispose()` aborts the running load through its `abortSignal`, and a late result from an aborted load is discarded. See [Status and ownership](resource-lifecycle.md).

- [Creating a resource](resource.md): params, the loader and reading the result.
- [Status and ownership](resource-lifecycle.md): the status lifecycle, owners and cancellation.
- [Policies and caching](policies.md): debounce, throttle, retries and shared caches.
- [Actions and mutations](actions.md): writes, idempotency keys and optimistic updates.
- [Resources in React](resources-in-react.md): showing loading, error and refreshing states.
- [Resources on the server](server-data.md): preloading, transferring and seeding.

## HTTP client

`createHttpClient({ baseUrl })` creates a client with no global state. Every `request` names a `decode` function that turns the response into a typed value, and statuses outside 200–299 reject before decoding. Interceptors wrap every request, and the `fetch` option swaps the transport for a test double or a server adapter.

- [HTTP requests](http-client.md): typed responses, errors, cancellation and URL rules.
- [Interceptors](interceptors.md): auth headers, error mapping and their order.
- [HTTP as a service](http-services.md): injecting the client, faking it in tests and using it on the server.

## Observables

`@joinbud/interop` converts between signals and Observable streams, with an optional RxJS entry point. Use it when data arrives as a stream instead of a request:

::example observable#convert

See [Observables and RxJS](../signals/observables.md) for the details.

## Pitfalls

- **Copying server data into a store.** The copy goes stale and loses its loading and error states. Keep server data in a resource and derive from `value()` with a [computed signal](../signals/computed.md).
- **Loading data in a component or effect.** Effects are synchronous and React may throw a render away. Load in a resource owned by a service.
- **Sharing state between server requests.** Create stores, resources, caches and HTTP clients per owner. On the server, that means per request: see [Request scopes](../rendering/request-scopes.md).

## API reference

- [`store`](/docs/api/store/store), [`Store`](/docs/api/store/Store), [`reactiveMap`](/docs/api/store/reactiveMap), [`reactiveSet`](/docs/api/store/reactiveSet)
- [`resource`](/docs/api/resource/resource), [`Resource`](/docs/api/resource/Resource), [`ResourceOptions`](/docs/api/resource/ResourceOptions), [`ResourcePolicy`](/docs/api/resource/ResourcePolicy)
- [`createResourceCache`](/docs/api/resource/createResourceCache), [`CachePolicy`](/docs/api/resource/CachePolicy), [`action`](/docs/api/resource/action)
- [`createHttpClient`](/docs/api/http/createHttpClient), [`HttpClientOptions`](/docs/api/http/HttpClientOptions), [`HttpInterceptor`](/docs/api/http/HttpInterceptor)
- [`toSignal`](/docs/api/interop/toSignal), [`toObservable`](/docs/api/interop/toObservable), [`toRxObservable`](/docs/api/interop/rxjs/toRxObservable)
