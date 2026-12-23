# joinbud server

Build and run the native HTTP server. `joinbud server` is short for `joinbud native server`.

```sh
joinbud server build <entry>
joinbud server run [--listen <address:port>] [--timeout-ms <n>]
```

## Flags

| Flag                      | Subcommand | Default          | Effect                                           |
| ------------------------- | ---------- | ---------------- | ------------------------------------------------ |
| `--listen <address:port>` | `run`      | `127.0.0.1:3000` | Address and port. Use port `0` for any free port |
| `--timeout-ms <n>`        | `run`      | `10000`          | Longest time one call may take, from 1 to 120000 |

## Behaviour

These commands drive `@joinbud/native-server`, which serves the handlers of a [`@joinbud/native-api`](../native/api.md) registry over HTTP. Install it in the app. They run with Node.js 24, and building needs Rust 1.100.1.

`joinbud server build <entry>` bundles the handlers that `<entry>` default-exports and builds the release HTTP host. Output goes to `.joinbud/native-server/`; a build is selected only after it succeeds.

`joinbud server run` starts the last successful build. It checks the SHA-256 of the host and the worker bundle against the manifest before starting them. Once the worker is ready, the server prints `JOINBUD_NATIVE_SERVER_LISTEN=<address>` on standard output. `SIGINT` and `SIGTERM` stop accepting connections, cancel calls in progress and close the worker.

The server has no authentication or TLS of its own. Read [Native HTTP server](../native/server.md) before binding it to anything but loopback.

## Examples

```sh
joinbud server build src/server.entry.ts
joinbud server run
joinbud server run --listen 127.0.0.1:0 --timeout-ms 5000
```

## Exit status

`build`: 0 when the build was selected. `run`: 0 after a clean shutdown; non-zero when there is no build, a checksum does not match or the server fails to start.
