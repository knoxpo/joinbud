# Resources on the server

On the server, you load a resource once with `preload()`, export its result with `transfer()`, and seed the browser's copy with `seed()` so the first client render does not fetch the same data again. Only the fields your encoder returns ever leave the server.

## When to use this

- A server-rendered page should include data, such as the product on a product page.
- The browser should start from the server's value instead of loading it a second time.
- Part of the loaded value is private, such as a cost price, and must not reach the page.

For values that are not resources, use the transfer schema described in [Transferring state and hydration](../rendering/hydration.md). For data the route cannot render without, see [Route resolvers](../routing/resolvers.md).

```steps One load, used on both sides
# The server calls preload() | One load runs, without activating the resource
# The server calls transfer() | The encoder picks the public fields, and the record gets a scope, version, key and load time
# The page carries the record | For example in an inert JSON script element
# The browser calls seed(record) | The record is accepted only if scope, version and key match, it is still fresh and decode does not throw
# * The browser calls activate() | A fresh seeded value for the same params is kept, so nothing is fetched. Otherwise the resource loads
```

## The transfer policy

A resource can only be transferred if you give it a `transfer` policy. It says how to identify the value, how old it may be, and how to encode and check it:

::example state-resource-transfer#policy

| Field      | Purpose                                                             |
| ---------- | ------------------------------------------------------------------- |
| `scope`    | Your application and owner, so records from other pages are refused |
| `version`  | The payload's schema version. Change it when the shape changes      |
| `key`      | The params as a string, so a record for another product is refused  |
| `maxAgeMs` | How long after the original load a record may still be used         |
| `encode`   | Returns only the fields that may be sent to the browser             |
| `decode`   | Checks the untrusted payload and rebuilds the value, or throws      |

## On the server

`preload()` runs one load without activating the resource. `transfer()` then returns a record for the current params, or `undefined` if the load did not succeed, the params changed or the record is too old:

::example state-resource-transfer#server

Embed the record in the page, for example in an inert JSON script element. Create the resource, like every other piece of server state, inside the request's own scope: see [Request scopes](../rendering/request-scopes.md).

## In the browser

Call `seed(record)` before activating the resource. It returns `true` when the scope, version and key match and the record is fresh, and sets `value()` with the status `'success'`:

::example state-resource-transfer#browser

When the seeded value matches the current params and is still fresh, `activate()` does not load. A later parameter change loads as usual. If `seed` returns `false`, the resource loads normally when it is activated. Freshness compares the record's server timestamp with the browser's clock: a record is rejected once it is older than `maxAgeMs`, and a server clock that runs ahead of the browser's does not reject it.

## How it relates to the other pieces

- `preload()` returns the same [result objects](resource-lifecycle.md#refresh-and-preload-results) as `refresh()`.
- The browser's resource is usually created by the same [service](resources-in-react.md) as on the server; seed it before the `InjectionProvider` activates.
- HTTP headers and credentials are never part of a transfer. Only the encoder's output is.

## Pitfalls

- **Encoding the whole value.** Anything the encoder returns is visible in the page. List the public fields explicitly.
- **Trusting the payload.** The record comes from the page. Validate it in `decode`.
- **Seeding after activation.** `seed` returns `false` once the resource is active or loading.
- **Forgetting to bump `version`.** An old page with the previous shape would decode into the wrong type.

## API reference

- [`ResourceTransferPolicy`](/docs/api/resource/ResourceTransferPolicy), [`ResourceTransfer`](/docs/api/resource/ResourceTransfer)
- [`Resource`](/docs/api/resource/Resource), [`ResourceResult`](/docs/api/resource/ResourceResult)
