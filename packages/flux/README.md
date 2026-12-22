# JoinBud Flux

Flux is a Rust HTTPS client with a JavaScript adapter for Bun and Node.js on macOS arm64. Each client reuses a connection pool for one HTTPS origin from trusted application configuration. The engine verifies TLS certificates and hostnames, negotiates HTTP/1.1 or HTTP/2, and rejects requests outside the configured origin. Redirects and automatic request retries are disabled.

## Verify and install locally

Use the repository’s Rust toolchain and install the locked Bun workspace dependencies. Then run the same command as the macOS arm64 CI job.

```sh
bun scripts/verify-flux.mjs
```

The command runs the Rust tests, builds one native addon, and installs local tarballs in an isolated consumer. It verifies the same Flux package against a local HTTPS fixture in Bun and Node.js and leaves the verified Flux tarball under `dist/flux/`. Install that tarball in a project with `bun add /path/to/joinbud-flux-0.4.0.tgz`.

JoinBud CI pins Bun 1.4.5 and Node.js 24.17.0 on macOS arm64. The package is private to the workspace.

## JavaScript

```js
import { createFluxClient } from '@joinbud/flux';

const origin = 'https://api.example.com';
const flux = createFluxClient({ origin, maxResponseBytes: 256 * 1024 });

try {
  const response = await flux.request('/items', {
    signal: AbortSignal.timeout(5_000),
  });
  if (!response.ok) throw new Error(`API returned ${response.status}`);
  console.log(response.json());
} finally {
  flux.close();
}
```

Pass a path or a same-origin URL to `flux.request`. Relative paths resolve against the configured HTTPS origin. The default method is GET. Pass `method`, `headers`, `body`, and `signal` to configure the request.

```js
const response = await flux.request('/orders', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ itemId: 'item-42', quantity: 1 }),
  signal: AbortSignal.timeout(5_000),
});

if (!response.ok) throw new Error(`Orders API returned ${response.status}`);
const order = response.json();
```

`FluxResponse` provides `status`, `ok`, `headers`, and a bounded `Buffer` in `body`. Its `text()` and `json()` methods read from that buffer synchronously and can be called more than once. Plain string and byte bodies and header records or tuples can go directly to the addon on clients without interceptors. Streams, forms, blobs and the existing interceptor chain use the Web API adapter with the same limits.

Use `flux.fetch(path, init)` for Fetch-compatible code and `createHttpClient({ baseUrl: origin, fetch: flux.fetch })` for integration with `@joinbud/http`. For a prebuilt `Request`, set `redirect: 'error'`. Set explicit headers for credentials required by the configured API. `privateCaPem` can supply a private set of trust roots for this client in place of platform roots.

Flux resolves the JavaScript call after reading the complete response body within its byte limit. A returned `Response` exposes the numeric status, headers, and body. `Request.signal` can cancel the call while it reads the body. `close()` cancels in-flight calls and releases the underlying client.

Flux owns HTTP framing and authority headers. Response bodies arrive as received, including any content encoding set by the server. The byte limit applies before any decoding done by the caller.

The defaults are 5 seconds to connect, 15 seconds per read, and 30 seconds for the total request. The client accepts up to 1 MiB per request body and 8 MiB per response body. It allows up to 32 in-flight requests and retains up to 16 idle connections per origin for reuse between bursts. Set `maxIdlePerOrigin` to change the idle limit, or to `0` to disable idle connection reuse.

Use `FluxError.code` to distinguish failure categories such as `POLICY_VIOLATION`, `RESOURCE_LIMIT`, `ABORTED`, `TIMEOUT`, and `NETWORK`. If a write may have been applied, `mayHaveExecuted` is `true`. Reconcile that operation with the API before deciding to send it again.

### TLS provider

Flux uses AWS-LC by default. Set `tlsProvider: 'openssl'` to select OpenSSL for one client or named cluster service.

```js
const flux = createFluxClient({
  origin: 'https://api.example.com',
  tlsProvider: 'openssl',
});
```

The packaged macOS arm64 addon bundles OpenSSL 4.0.4 from the locked source and links it statically. Clients in the same process can select different providers through their own Rustls configurations. Flux does not register a process-wide Rustls provider. Both selections verify certificates and hostnames using the platform trust store or the client's explicit `privateCaPem`. They support TLS 1.2 and TLS 1.3 and offer the hybrid `X25519MLKEM768` key-exchange group for TLS 1.3. An unknown or unavailable provider raises `INVALID_CONFIGURATION` when you create the client.

The addon uses its bundled OpenSSL configuration independently of the host's OpenSSL configuration file. The package includes OpenSSL notices in `dist/native/THIRD-PARTY-NOTICES.txt`.

### Interceptors

Use `interceptors` to add headers, inspect responses, or handle failures for `request()` and `fetch()`. Each interceptor can provide any of `onRequest`, `onResponse`, and `onError`. You can also set those hooks directly on a client or cluster. Hooks can be synchronous or asynchronous. The first interceptor wraps the ones after it.

```js
const flux = createFluxClient({
  origin: 'https://api.example.com',
  interceptors: [
    {
      onRequest(request) {
        const token = process.env.API_TOKEN;
        if (!token) return;
        const headers = new Headers(request.headers);
        headers.set('authorization', `Bearer ${token}`);
        return new Request(request, { headers });
      },
      onResponse(response, request) {
        console.log(request.method, response.status);
      },
    },
  ],
});
```

`onRequest(request)` can return a replacement `Request`, and `onResponse(response, request)` can return a replacement `Response`. Return `undefined` to forward the current value. HTTP responses with error statuses also reach `onResponse`.

`onError(error, request)` handles failures from that interceptor's hooks and downstream work after the interceptor starts. Return `undefined` to propagate the original error, throw to replace it, or return a `Response` to recover. Outer `onResponse` hooks receive the recovered response. Initial request validation and cluster queue rejection can happen before any interceptor runs.

Flux also accepts function interceptors `(request, next) => ...`. Return or await `next(request)` once to continue, or return a `Response` directly to skip dispatch. Flux checks the configured origin and supported options on the original request and on every forwarded request.

The original request signal and the final request signal can cancel the native call. The Fetch transport deadline covers native calls and body buffering. The direct request API also bounds reading a response returned by an interceptor. Use the request signal for asynchronous work you start in a hook.

### Clusters and shared requests

Use `createFluxCluster` when an app calls several configured HTTPS services. Each named service accepts the same options as `createFluxClient`. Reuse the cluster and create a separate scope for each user's credentials.

```js
import { createFluxCluster } from '@joinbud/flux';

const cluster = createFluxCluster({
  clients: {
    catalog: { origin: 'https://catalog.example.com', maxInFlight: 4 },
    orders: { origin: 'https://orders.example.com' },
  },
});
const token = process.env.CATALOG_API_TOKEN;
const scope = cluster.scope({
  headersByClient: {
    catalog: token ? { authorization: `Bearer ${token}` } : {},
  },
});

try {
  const [first, second] = await Promise.all([
    scope.request('catalog', '/items', {
      share: 'in-flight',
      timeoutMs: 5_000,
      signal: AbortSignal.timeout(3_000),
    }),
    scope.request('catalog', '/items', { share: 'in-flight' }),
  ]);
  if (!first.ok || !second.ok) throw new Error('Could not load the catalog');
  const itemsByCaller = [first.json(), second.json()];
  console.log(itemsByCaller);
} finally {
  scope.close();
  cluster.close();
}
```

Both `scope.request()` and `scope.fetch()` use the same queue, credentials, interceptors, and sharing policy. An eligible pending request can be shared across the two methods when both callers opt in. Each direct caller receives an independent buffer and each Fetch caller can consume its own response.

Sharing is opt-in for overlapping `GET` and `HEAD` requests in the same scope and service. The URL, query order, effective headers, and HTTP options must match. Writes, calls with hooks or interceptors at either level, and calls that override credentials in request options run independently. Each caller gets its own complete, bounded `Response` and can decode it separately.

If a response sets a cookie or sends `Vary: *`, Flux delivers it to the first caller still waiting and rejects the other callers with `POLICY_VIOLATION`.

Each caller has its own `signal` and `timeoutMs`, including time spent in the queue. The timeout defaults to the service's `totalTimeoutMs`, or 30 seconds. When the final caller stops waiting, Flux cancels the dispatched request. Closing a scope cancels its own callers. Closing the cluster closes all scopes and service clients.

Cluster defaults are 16 active requests (`maxInFlight`), 64 queued requests (`maxQueued`), and 32 callers per shared request (`maxSubscribersPerRequest`). A service can set its own `maxInFlight`, which defaults to the cluster's limit. A request that needs a queue slot rejects with `RESOURCE_LIMIT` when the queue is full.

#### Cluster interceptors

Cluster interceptors run for every named service and wrap the selected service's interceptors. Each cluster hook receives `{ client }` as its last argument. In this example, the catalog interceptor adds an `Accept` header and recovers from a failed network read. The cluster interceptor logs the service name and status, including the recovered response.

```js
import { createFluxCluster, FluxError } from '@joinbud/flux';

const cluster = createFluxCluster({
  interceptors: [
    {
      onResponse(response, _request, { client }) {
        console.log(client, response.status);
      },
    },
  ],
  clients: {
    catalog: {
      origin: 'https://catalog.example.com',
      interceptors: [
        {
          onRequest(request) {
            const headers = new Headers(request.headers);
            headers.set('accept', 'application/json');
            return new Request(request, { headers });
          },
          onError(error, request) {
            if (
              request.method === 'GET' &&
              error instanceof FluxError &&
              error.code === 'NETWORK'
            ) {
              return Response.json({ error: 'Catalog unavailable' }, { status: 503 });
            }
          },
        },
      ],
    },
    orders: { origin: 'https://orders.example.com' },
  },
});
```

The interceptor chain starts when the request gets a dispatch slot, with scope headers already applied. Flux checks the selected service's origin and supported options on every forwarded request. The original caller signal can still cancel a replaced request. Adding a cluster interceptor makes requests to every service run independently.

#### Top-level request and response hooks

Flux also accepts `onRequest` and `onResponse` on the standalone, named service, or cluster options directly. They use the same arguments and return values as the interceptor hooks.

Each level's hooks wrap its interceptors, and cluster hooks wrap the named service. When both levels apply, the cluster request hook runs first and the cluster response hook sees the service's final response.

```js
const cluster = createFluxCluster({
  onRequest(request, { client }) {
    console.log(client, request.method);
  },
  onResponse(response, _request, { client }) {
    console.log(client, response.status);
  },
  clients: {
    catalog: {
      origin: 'https://catalog.example.com',
      onRequest(request) {
        const headers = new Headers(request.headers);
        headers.set('accept', 'application/json');
        return new Request(request, { headers });
      },
      onResponse(response) {
        const headers = new Headers(response.headers);
        headers.set('x-service', 'catalog');
        return new Response(response.body, {
          status: response.status,
          statusText: response.statusText,
          headers,
        });
      },
    },
    orders: { origin: 'https://orders.example.com' },
  },
});
```

## Rust

```rust
use joinbud_flux::{Bytes, CancellationToken, FluxClient, FluxConfig, Request};

async fn list_items() -> Result<Bytes, Box<dyn std::error::Error>> {
    let client = FluxClient::new(FluxConfig::new("https://api.example.com")?)?;
    let request = Request::builder().uri("/items").body(Bytes::new())?;
    let response = client.send_buffered(request, CancellationToken::new()).await?;
    Ok(response.into_body())
}
```

Reuse the client across requests. Use `send` with `next_chunk` to read the Rust response incrementally. Read to completion or drop the response to release its in-flight slot.

To select OpenSSL from Rust, enable the `openssl` Cargo feature for `joinbud-flux` and set `config.tls_provider = TlsProvider::OpenSsl` before constructing the client.
