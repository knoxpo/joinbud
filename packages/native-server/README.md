# JoinBud Native Server

`@joinbud/native-server` provides a headless Axum transport for handlers defined with `@joinbud/native-api`. Cargo builds the independent Rust HTTP host. The app's TypeScript handler registry runs in a persistent Node.js worker. Install this CLI in the headless application, and import handler contracts from `@joinbud/native-api`.

## Build and run

Default-export a registry from the server entry. Register portable and server-only handlers there, then keep any server-only implementations in `*.server.ts` files so JoinBud Native's desktop analyzer can enforce the import boundary.

```sh
bun install --ignore-scripts
bun run build:server
bun run start:server
```

Add the following scripts to the app manifest.

```json
{
  "scripts": {
    "build:server": "joinbud-native-server build src/server.entry.ts",
    "start:server": "joinbud-native-server run"
  }
}
```

Use Node.js 24 to execute the CLI and Rust 1.100.1 with Cargo to build the host. The verified runtime version is Node 24.17.0. Build output includes the platform-host binary, worker bundle, dependency graph, and manifest. The CLI selects the generation atomically on a successful build and verifies the host and worker SHA-256 checksums before launch. A running server keeps its loaded generation until it is restarted.

The default bind address is `127.0.0.1:3000`. Use `run --listen 127.0.0.1:0` for an ephemeral port. The selected address appears as `JOINBUD_NATIVE_SERVER_LISTEN=<address>` once the worker has completed its startup handshake. The HTTP listener uses plaintext. An explicitly public deployment can terminate TLS at its proxy and apply authorization in the registry. The server process inherits its application configuration from the environment.

## Transport

Send JSON input in a POST to `/api/<route-id>`. The registry validates input and output, applies its authorization policy, and creates an isolated request scope. An optional `Authorization` header is passed to the policy. The result is a JSON envelope with either `ok: true` and `value`, or `ok: false` and a portable `error` with code and message.

Requests accept up to 64 KiB of JSON. The host allows 32 concurrent handler calls and applies a 10-second maximum deadline by default. Use `run --timeout-ms <duration>` to configure the maximum up to 120 seconds. A caller can request a shorter deadline with `X-JoinBud-Timeout-Ms`. The host cancels the worker request on deadline or disconnect. Async handlers can observe cancellation through their context's `AbortSignal` and release resources promptly. SIGINT and SIGTERM stop the listener, abort pending requests, and close the worker with a bounded shutdown wait.
