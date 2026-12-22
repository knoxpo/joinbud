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
  const response = await flux.fetch('/items', {
    signal: AbortSignal.timeout(5_000),
  });
  if (!response.ok) throw new Error(`API returned ${response.status}`);
  console.log(await response.json());
} finally {
  flux.close();
}
```

Pass a path or a same-origin URL to `flux.fetch`. Relative paths resolve against the configured HTTPS origin. Pass `method`, `headers`, `body`, and `signal` as Fetch options. Flux rejects redirects by default for paths and URLs.

Use `createHttpClient({ baseUrl: origin, fetch: flux.fetch })` to use Flux with `@joinbud/http`. For a prebuilt `Request`, set `redirect: 'error'`. Set explicit headers for credentials required by the configured API. `privateCaPem` can supply a private set of trust roots for this client in place of platform roots.

Flux resolves the JavaScript call after reading the complete response body within its byte limit. A returned `Response` exposes the numeric status, headers, and body. `Request.signal` can cancel the call while it reads the body. `close()` cancels in-flight calls and releases the underlying client.

Flux owns HTTP framing and authority headers. Response bodies arrive as received, including any content encoding set by the server. The byte limit applies before any decoding done by the caller.

The defaults are 5 seconds to connect, 15 seconds per read, and 30 seconds for the total request. The client accepts up to 1 MiB per request body and 8 MiB per response body. It allows up to 32 in-flight requests and 4 idle connections per origin. Adjust these limits when creating a client.

Use `FluxError.code` to distinguish failure categories such as `POLICY_VIOLATION`, `RESOURCE_LIMIT`, `ABORTED`, `TIMEOUT`, and `NETWORK`. If a write may have been applied, `mayHaveExecuted` is `true`. Reconcile that operation with the API before deciding to send it again.

### Interceptors

Use `interceptors` to add headers or inspect responses for a client. The first interceptor runs first on the way out and last on the way back.

```js
const flux = createFluxClient({
  origin: 'https://api.example.com',
  interceptors: [
    (request, next) => {
      const token = process.env.API_TOKEN;
      if (!token) return next(request);
      const headers = new Headers(request.headers);
      headers.set('authorization', `Bearer ${token}`);
      return next(new Request(request, { headers }));
    },
  ],
});
```

Return or await `next(request)` to send the request and optionally inspect its `Response`. An interceptor can call `next` once while it runs, or return its own `Response` to skip dispatch. Flux checks the configured origin and supported options on the original request and on every forwarded request.

The original request signal and the final request signal can cancel the native call. The request deadline starts when Flux reaches the transport and covers body buffering. Use the original request signal for any asynchronous work you start in an interceptor.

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
