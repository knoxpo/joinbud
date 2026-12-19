# JoinBud Native API

`@joinbud/native-api` defines portable typed handlers and generates a client from their shared route declarations. Use Standard Schema v1 validators such as Zod for input and output. The handler receives validated input, and the generated client returns the validated output type.

```ts
import {
  createClient,
  createLocalTransport,
  createRegistry,
  defineHandler,
  defineRoute,
} from '@joinbud/native-api';
import { z } from 'zod';

const quote = defineRoute({
  id: 'orders.quote',
  exposure: 'portable',
  input: z.object({ quantity: z.number().int().positive() }),
  output: z.object({ cents: z.number().int() }),
});

const handlers = [defineHandler(quote, ({ quantity }) => ({ cents: quantity * 1250 }))];
const registry = createRegistry({ handlers });
const orders = createClient({ quote }, createLocalTransport(registry));

const result = await orders.quote({ quantity: 2 });
if (result.ok) console.log(result.value.cents);
```

`createLocalTransport` calls the registry directly. For Axum, export the same registry from the headless server entry and use `createHttpTransport(origin)` with the shared route declarations. Use HTTPS for remote origins. Plain HTTP is available on loopback IP addresses such as `127.0.0.1` and `[::1]`. This transport sends a JSON POST to `/api/<route-id>` and reads the same `ApiResult` envelope. Handler input and output cross these interfaces as ordinary JSON values. Schema transforms may shape input for the handler or normalize output before returning it.

## Route exposure and request policy

| Exposure   | Local dispatch | Axum HTTP   |
| ---------- | -------------- | ----------- |
| `portable` | Available      | Available   |
| `local`    | Available      | Unavailable |
| `server`   | Unavailable    | Available   |

Place server-only handler implementations and their dependencies in `*.server.ts` modules. Desktop clients that call those routes import the shared route declarations. Add handlers explicitly to each target's registry.

Set a route's `permission` and supply the registry's `authorize` function to require access control on both transports. The caller supplies its credential through `authorization` on client methods. The authorizer validates the credential and returns exactly `true` to grant the route's permission. A missing credential yields `UNAUTHORIZED`, and a denied permission yields `FORBIDDEN`.

The registry resolves exposure, authorizes the request, validates input, acquires its optional scope, runs the handler, validates output, and disposes the scope. Set `createScope` to initialize independent per-request services and provide an optional cleanup callback. A handler can report an expected failure by throwing `NativeApiError` with a documented code. The client can branch on `result.error.code`. Provider exceptions and invalid handler output return the fixed `INTERNAL` error.

## Cancellation and registry updates

Client methods accept `signal` and `timeoutMs` in their second argument. Timeout values range from 1 to 300,000 milliseconds, with the server applying its configured upper bound. Handlers receive an `AbortSignal` through their context and should pass it into async operations. A cancelled caller can return before the handler finishes unwinding. The registry runs the scope's cleanup once the handler settles. HTTP worker dispatch holds its capacity slot through settlement, so the worker keeps tracking the handler until cleanup completes even after the HTTP caller receives a deadline or disconnects.

Use `createRegistrySlot` to install a replacement registry atomically. New requests go to the replacement. In-flight requests keep their original handler and scope until completion or cancellation.
