/** Declare typed API routes, serve them from a registry and call them through a generated client. */
import assert from 'node:assert/strict';
import {
  createClient,
  createHttpTransport,
  createLocalTransport,
  createRegistry,
  createRegistrySlot,
  defineHandler,
  defineRoute,
  NativeApiError,
} from '@joinbud/native-api';

// #region routes
// Routes take Standard Schema validators, such as Zod schemas. This helper writes one by hand
// from a type guard, so the example needs no schema library.
function schema<T>(check: (value: unknown) => value is T) {
  return {
    '~standard': {
      version: 1 as const,
      vendor: 'orders-example',
      validate: (value: unknown) =>
        check(value) ? { value } : { issues: [{ message: 'Invalid value' }] },
      types: undefined as { input: T; output: T } | undefined,
    },
  };
}
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

// A route is a shared declaration: the handler and every client import the same object.
const quote = defineRoute({
  id: 'orders.quote',
  exposure: 'portable', // reachable by direct calls and over HTTP
  input: schema(
    (value): value is { quantity: number } => isRecord(value) && Number.isInteger(value.quantity),
  ),
  output: schema(
    (value): value is { cents: number } => isRecord(value) && Number.isInteger(value.cents),
  ),
});
const cancel = defineRoute({
  id: 'orders.cancel',
  exposure: 'portable',
  input: schema(
    (value): value is { id: string } => isRecord(value) && typeof value.id === 'string',
  ),
  output: schema(
    (value): value is { cancelled: boolean } =>
      isRecord(value) && typeof value.cancelled === 'boolean',
  ),
  permission: 'orders:write', // callers must present a credential that grants this
});
// #endregion

// #region registry
const registry = createRegistry({
  handlers: [
    // The handler receives validated input, and its result is validated before it is returned.
    defineHandler(quote, ({ quantity }) => ({ cents: quantity * 1250 })),
    defineHandler(cancel, ({ id }) => {
      // An expected failure: the caller receives this code. Any other error becomes INTERNAL.
      if (id !== 'A-1') throw new NativeApiError('NOT_FOUND');
      return { cancelled: true };
    }),
  ],
  // Runs for routes with a permission. Only `true` grants it.
  authorize: (ctx) => ctx.permission === 'orders:write' && ctx.authorization === 'Bearer staff',
});
// #endregion

// #region client
// The local transport calls the registry in this process. Each route key becomes a method.
const orders = createClient({ quote, cancel }, createLocalTransport(registry));

const quoted = await orders.quote({ quantity: 2 });
if (quoted.ok) console.log(quoted.value.cents); // 2500

// Failures are values with a code. Client methods do not reject.
const anonymous = await orders.cancel({ id: 'A-1' });
if (!anonymous.ok) console.log(anonymous.error.code); // UNAUTHORIZED

const staff = { authorization: 'Bearer staff', timeoutMs: 1000 };
const cancelled = await orders.cancel({ id: 'A-1' }, staff);
const missing = await orders.cancel({ id: 'B-9' }, staff);
if (!missing.ok) console.log(missing.error.code); // NOT_FOUND
// #endregion

// #region slot
// A slot is a registry whose handlers can be replaced as a whole, for example after a rebuild.
const slot = createRegistrySlot(registry);
const live = createClient({ quote }, createLocalTransport(slot));

slot.replace(
  createRegistry({
    handlers: [defineHandler(quote, ({ quantity }) => ({ cents: quantity * 1000 }))],
  }),
);
console.log(slot.generation); // 2: one replacement after the initial registry

// New calls reach the replacement. Calls that were already running finish on the old registry.
const repriced = await live.quote({ quantity: 2 });
if (repriced.ok) console.log(repriced.value.cents); // 2000
// #endregion

// #region http
// The HTTP transport posts JSON to `/api/<route id>` and reads the same result back.
// This small server stands in for the native server, which serves a registry at that path.
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(request) {
    const result = await registry.dispatch({
      routeId: decodeURIComponent(new URL(request.url).pathname.slice('/api/'.length)),
      input: await request.json(),
      transport: 'http',
      authorization: request.headers.get('authorization') ?? undefined,
    });
    return Response.json(result, { status: result.ok ? 200 : 400 });
  },
});

// The origin must use HTTPS, or plain HTTP on a loopback IP address such as 127.0.0.1.
const remote = createClient({ quote, cancel }, createHttpTransport(server.url));
const overHttp = await remote.quote({ quantity: 3 });
const refused = await remote.cancel({ id: 'A-1' }, { authorization: 'Bearer guest' });
if (!refused.ok) console.log(refused.error.code); // FORBIDDEN
await server.stop();
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
assert.deepEqual(quoted, { ok: true, value: { cents: 2500 } });
assert.deepEqual(anonymous, {
  ok: false,
  error: { code: 'UNAUTHORIZED', message: 'Authorization is required' },
});
assert.deepEqual(cancelled, { ok: true, value: { cancelled: true } });
assert.equal(!missing.ok && missing.error.code, 'NOT_FOUND');
assert.equal(slot.generation, 2);
assert.deepEqual(repriced, { ok: true, value: { cents: 2000 } });
assert.deepEqual(overHttp, { ok: true, value: { cents: 3750 } });
assert.equal(!refused.ok && refused.error.code, 'FORBIDDEN');
// Invalid input never reaches the handler, and a deadline outside 1 to 300,000 ms is rejected.
// @ts-expect-error quantity must be a number
const invalid = await orders.quote({ quantity: 'two' });
assert.equal(!invalid.ok && invalid.error.code, 'INVALID_INPUT');
const badDeadline = await orders.quote({ quantity: 1 }, { timeoutMs: 0 });
assert.equal(!badDeadline.ok && badDeadline.error.code, 'INVALID_INPUT');
const unknown = await registry.dispatch({
  routeId: 'orders.none',
  input: null,
  transport: 'local',
});
assert.equal(!unknown.ok && unknown.error.code, 'NOT_FOUND');
assert.equal(Object.isFrozen(quote), true);
assert.throws(() => defineRoute({ ...quote, id: '../orders' }), /Invalid native API route ID/);
assert.throws(
  () =>
    createRegistry({
      handlers: [
        defineHandler(quote, () => ({ cents: 0 })),
        defineHandler(quote, () => ({ cents: 0 })),
      ],
    }),
  /Duplicate native API route ID/,
);
assert.throws(() => createHttpTransport('http://localhost:3000'), /HTTPS origin or a loopback IP/);
assert.throws(
  () => createHttpTransport('https://example.com/api'),
  /HTTPS origin or a loopback IP/,
);
const offline = await createClient({ quote }, createHttpTransport(server.url)).quote({
  quantity: 1,
});
assert.equal(!offline.ok && offline.error.code, 'UNAVAILABLE');
