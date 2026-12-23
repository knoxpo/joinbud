# Native HTTP server

`@joinbud/native-server` serves the handlers of a [`@joinbud/native-api`](api.md) registry over HTTP. It is optional and has no user interface: a Rust program built on Axum accepts requests and passes each one to a Node.js worker that runs your handlers.

## Write the entry

The server entry default-exports a registry:

```ts
// src/server.entry.ts
import { createRegistry } from '@joinbud/native-api';
import { quoteHandler } from './quote.server';

export default createRegistry({ handlers: [quoteHandler] });
```

## Build and run

```json
{
  "scripts": {
    "build:server": "joinbud server build src/server.entry.ts",
    "start:server": "joinbud server run"
  }
}
```

| Command                                                                          | What it does                                        |
| -------------------------------------------------------------------------------- | --------------------------------------------------- |
| [`joinbud server build <entry>`](../cli/server.md)                               | Bundle the handlers and build the release HTTP host |
| [`joinbud server run [--listen <address>] [--timeout-ms <n>]`](../cli/server.md) | Start the last successful build                     |

`joinbud` runs `@joinbud/native-server` from the app with Node.js 24. Building needs Rust 1.100.1. Output goes to `.joinbud/native-server/`; a build is selected only after it succeeds, and `run` checks the SHA-256 of the host and the worker bundle against the manifest before starting them.

| Option         | Default          | Meaning                                          |
| -------------- | ---------------- | ------------------------------------------------ |
| `--listen`     | `127.0.0.1:3000` | Address and port. Use port `0` for any free port |
| `--timeout-ms` | `10000`          | Longest time one call may take, from 1 to 120000 |

Once the worker is ready, the server prints `JOINBUD_NATIVE_SERVER_LISTEN=<address>` on standard output. `SIGINT` and `SIGTERM` stop accepting connections, cancel calls in progress and close the worker.

## The one endpoint

```text
POST /api/<route-id>
Content-Type: application/json
```

The body is the route's input as JSON. The response is the result envelope described in [typed routes](api.md), with a matching status:

| Status | Code                                                          |
| ------ | ------------------------------------------------------------- |
| 200    | success                                                       |
| 400    | `INVALID_INPUT`                                               |
| 401    | `UNAUTHORIZED`                                                |
| 403    | `FORBIDDEN`                                                   |
| 404    | `NOT_FOUND`                                                   |
| 408    | `DEADLINE_EXCEEDED`, when the request body arrives too slowly |
| 413    | `INVALID_INPUT`, when the body is over the size limit         |
| 499    | `CANCELLED`                                                   |
| 500    | `INTERNAL`                                                    |
| 503    | `UNAVAILABLE`                                                 |
| 504    | `DEADLINE_EXCEEDED`                                           |

Two request headers are read. `Authorization` is handed to the registry's `authorize` function unchanged. `X-JoinBud-Timeout-Ms` asks for a shorter deadline than the server's maximum; it cannot raise it. Every response is sent with `Cache-Control: no-store`.

```steps How the server handles one request
# Accept | At most 256 connections are open at once
# Check the address and headers | In the Rust host
- Host header: Must be a loopback name when the server listens on loopback, otherwise 403
- Route ID: Must have the form of a route ID, otherwise 404
# Read the body | JSON of at most 64 KiB, within 30 seconds
# Pass it to the worker | At most 32 calls run at once. Further ones get 503
# * Run the route | In the worker
- [Registry](api.md): Checks the exposure, the permission and the input, runs the handler, then checks its output
# Answer | The result as JSON, with the status from the table above
```

## Limits

| Limit                         | Value                               |
| ----------------------------- | ----------------------------------- |
| Request body                  | 64 KiB                              |
| Response value                | 128 KiB                             |
| Calls running at once         | 32; further calls get `UNAVAILABLE` |
| Open connections              | 256                                 |
| Time to send request headers  | 10 s                                |
| Time to send the request body | 30 s                                |

## Security

The server has no authentication of its own. Read this before exposing it.

- **It listens on loopback by default.** Only programs on the same machine can connect.
- **On loopback, the `Host` header is checked.** A request whose `Host` is not `localhost`, `127.0.0.1` or `[::1]` gets 403. This stops a web page from reaching the server through a domain name that resolves to your machine.
- **Binding elsewhere prints a warning.** With `--listen 0.0.0.0:3000` anyone who can reach the port can call every route that has no `permission`. Give routes permissions and validate credentials in `authorize`.
- **There is no TLS.** For a public deployment, put a reverse proxy that terminates HTTPS in front.
- **There are no CORS headers.** Browsers on other origins cannot read responses, and the JSON content type requirement blocks simple cross-site form posts.

## Calling it

From any TypeScript program that shares the route declarations:

```ts
import { createClient, createHttpTransport } from '@joinbud/native-api';
import { quote } from './routes';

const orders = createClient({ quote }, createHttpTransport('http://127.0.0.1:3000'));
const result = await orders.quote({ quantity: 2 });
```
