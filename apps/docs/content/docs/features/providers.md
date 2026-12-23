# Providers

The engine does no input or output: you give it a configuration with `apply`. A provider fetches configurations, and `connect` keeps an engine supplied from one, with polling, retries, a cache and a status. This page covers both, and how to write a provider for your own source. The code is the checked example [Providers](/docs/examples/features-providers).

## Local and remote together

Definitions always ship with your code. A configuration from elsewhere is optional, and you can ship one of those too:

::example features-providers#engine

`bundled` is in effect from the start and `connect` replaces it when a larger revision arrives. An application that needs no remote control leaves `project`, `environment` and `config` out and needs nothing from this page.

## Connect over HTTP

`httpProvider` loads a JSON document from an address:

::example features-providers#http

It sends the `ETag` of the last answer as `If-None-Match`, so an unchanged document is not sent again. Any status other than 200 or an expected 304 counts as a failure. Pass your own `fetch` to add authentication and a timeout. The timeout matters: while a load is under way, nothing is retried.

A browser must get only [public configuration](server.md#client-configuration). The [HTTP handler](http.md) has a route for it.

## Follow the status

::example features-providers#status

`settled` resolves when the first load succeeded or, if it failed, when the cache has been read as well. Decisions work before that, with what the engine has.

| State          | Meaning                                                                                                              |
| -------------- | -------------------------------------------------------------------------------------------------------------------- |
| `initializing` | This connection has not accepted anything yet                                                                        |
| `ready`        | The last sync succeeded                                                                                              |
| `degraded`     | The last sync failed, or a newer revision is known to exist                                                          |
| `stale`        | Only a stored configuration is in effect, nothing was confirmed for `staleAfterMs`, or the configuration has expired |
| `closed`       | `close()` was called                                                                                                 |

The usual changes between these states. `close()` leads to `closed` from every state:

```mermaid
stateDiagram-v2
  [*] --> initializing: connect
  initializing --> ready: provider delivers a configuration
  initializing --> stale: only the cache has one
  ready --> degraded: sync fails, or a newer revision is known
  degraded --> ready: sync gives the newest known revision
  ready --> stale: staleAfterMs or expiry passes
  degraded --> stale: staleAfterMs or expiry passes
  stale --> ready: provider confirms or delivers one that has not expired
```

`problem` says what is wrong:

| Code             | Meaning                                                        |
| ---------------- | -------------------------------------------------------------- |
| `transport`      | The provider failed                                            |
| `invalid`        | The configuration has errors, listed in `issues`               |
| `unsupported`    | The configuration needs a newer version of the package         |
| `scope-mismatch` | It is for another project, environment, manifest or tenant     |
| `expired`        | It was accepted but is past its expiry                         |
| `behind`         | A newer revision is known than the provider delivers           |
| `cache`          | Reading or writing the cache failed, which changes no decision |

The status never influences a decision. When a load fails or a document is refused, the last good configuration stays in effect. To stop features after some time without contact, publish the configuration with `expiresAtMs`. Once it has expired, every feature is unavailable, except those defined with `onExpired: 'last-known-good'`. The engine reads no clock, so move the time of long-lived scopes with `scope.refreshTime(Date.now())`.

::demo features-connection A client with a real connection and a clock that you move. Cut it off and wait: the last good configuration keeps working, a kill switch does not arrive, and after an hour the configuration expires. Then app.search is unavailable, while app.drafts, defined with last-known-good, stays on.

## Polling and retries

- `pollMs` loads again after that time, varied by up to 10 percent so that clients spread out. Without it, only failures are retried.
- After a failure the connection waits `retryMs` (1 second by default) and doubles the delay up to `maxRetryMs` (60 seconds by default). Each delay is shortened by a random amount of up to half.
- `connection.refresh()` loads now, for example when a device comes back online. It joins a load that is already under way.
- `connection.close()` stops everything. The engine keeps its configuration. Close the connection before you dispose the engine.

A change needs time to arrive. With polling, that is about the poll interval at most, and longer after failures. An offline client does not learn of a new kill switch at all, so the server must refuse the operation as well.

## Keep the last good configuration

A cache lets an application start with the last confirmed configuration when the first load fails or is slow:

::example features-providers#cache

A cache has two functions, `read` and `write`, and stores plain JSON. What it returns is validated like any other input. Until a provider confirms it, the status is `stale`. `maxCacheAgeMs` ignores entries that were confirmed longer ago.

Use one cache key per project, environment and tenant. On a client, everyone with access to the device can read and change it.

## Push updates

With a `subscribe` function, a provider can deliver updates as they are published. It may send a whole configuration or a patch with the changes since an exact revision:

::example features-providers#patch

`set` replaces the whole policy of a feature and does not merge fields. A patch is applied only if its `baseRevision` is the revision in effect. A patch to a revision that is not newer is ignored. In any other case, or if the patch has a field this version does not know, the complete configuration is loaded instead. Patches work for project configuration. For a tenant, a newer patch always leads to a complete load.

## Write your own provider

A provider is an object with a `load` function and, if you like, `subscribe` and `close`:

::example features-providers#own

Then connect it like the built-in one:

::example features-providers#push

The contract:

- `load(cancellation)` returns the complete configuration, already parsed. To report a failure, throw. It must settle in the end, so put a timeout on the transport.
- `load` may return `undefined` for "unchanged since the last load of this connection". `cancellation` identifies the connection, so one provider can serve several. The first load must return a document.
- `cancellation.aborted` becomes true when the connection closes. A result that arrives later is ignored. It is a plain object and not an `AbortSignal`, so you cannot pass it to `fetch` as `signal`.
- `subscribe(receive, onError)` returns a function that ends the subscription. Call `onError` when the subscription is lost and cannot recover. The connection then subscribes again after a delay.
- `close()` releases what the provider holds, such as a socket. It is called each time a connection closes, so a provider that serves several must not release what the others still use.

You do not have to validate anything or remember revisions. The engine checks every document, and an older revision never replaces a newer one. Checks cannot tell who wrote a document, though, so use a transport you trust.

## Tenants

A connection follows either the project or one tenant. For a tenant, open a second one on the same engine with the `tenantId` option. A document that names another tenant is refused. See [Tenants](tenants.md).

## Next

- [Configuration](configuration.md): what a document contains.
- [HTTP](http.md) and [Control plane](control-plane.md): publish configurations from your own server.
