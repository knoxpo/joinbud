import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import {
  createClient,
  createHttpTransport,
  createLocalTransport,
  createRegistry,
  createRegistrySlot,
  defineHandler,
  defineRoute,
  NativeApiError,
} from '../../packages/native-api/dist/index.js';

const schema = (check, transform = (input) => input) => ({
  '~standard': {
    version: 1,
    vendor: 'fixture',
    validate: (input) =>
      check(input) ? { value: transform(input) } : { issues: [{ message: 'invalid' }] },
  },
});
const input = schema(
  (value) => typeof value === 'string',
  (value) => value.trim(),
);
const output = schema(Number.isSafeInteger);
const route = defineRoute({
  id: 'order.amount',
  exposure: 'portable',
  input,
  output,
  permission: 'order:read',
});
const authorization = 'fixture-authorization';
const dispatch = (registry, options) =>
  registry.dispatch({
    routeId: route.id,
    input: ' 2 ',
    transport: 'local',
    authorization,
    ...options,
  });
const clientOf = (registry) => createClient({ amount: route }, createLocalTransport(registry));
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

test('native API shares validation, authorization, and errors across dispatch kinds', async () => {
  const checkedTransports = [];
  const registry = createRegistry({
    handlers: [
      defineHandler(route, (input, ctx) => {
        assert.equal(ctx.routeId, route.id);
        assert.ok(ctx.signal instanceof AbortSignal);
        assert.match(ctx.requestId, /^[a-f0-9-]+$/);
        if (input === 'missing') throw new NativeApiError('NOT_FOUND');
        if (input === 'fail') throw new Error('private provider details');
        return Number(input);
      }),
    ],
    authorize(ctx) {
      assert.equal(ctx.permission, 'order:read');
      checkedTransports.push(ctx.transport);
      return ctx.authorization === authorization;
    },
  });
  for (const transport of ['local', 'http']) {
    assert.deepEqual(await dispatch(registry, { transport }), { ok: true, value: 2 });
    assert.equal(
      (await dispatch(registry, { transport, input: ['2'] })).error.code,
      'INVALID_INPUT',
    );
    assert.equal(
      (await dispatch(registry, { transport, input: undefined })).error.code,
      'INVALID_INPUT',
    );
    assert.equal(
      (await dispatch(registry, { transport, authorization: undefined })).error.code,
      'UNAUTHORIZED',
    );
    assert.equal(
      (await dispatch(registry, { transport, authorization: 'wrong' })).error.code,
      'FORBIDDEN',
    );
    assert.equal(
      (await dispatch(registry, { transport, input: 'missing' })).error.code,
      'NOT_FOUND',
    );
    const failure = {
      ok: false,
      error: { code: 'INTERNAL', message: 'Request could not be completed' },
    };
    assert.deepEqual(await dispatch(registry, { transport, input: 'fail' }), failure);
    assert.deepEqual(await dispatch(registry, { transport, input: 'not an integer' }), failure);
  }
  assert.deepEqual(new Set(checkedTransports), new Set(['local', 'http']));
  assert.deepEqual(await clientOf(registry).amount('3', { authorization }), { ok: true, value: 3 });
});

test('native API enforces exposure and closed permission defaults', async () => {
  const server = defineRoute({ id: 'order.summary', exposure: 'server', input, output });
  const local = defineRoute({ id: 'order.draft', exposure: 'local', input, output });
  const registry = createRegistry({
    handlers: [
      defineHandler(route, Number),
      defineHandler(server, Number),
      defineHandler(local, Number),
    ],
  });
  assert.throws(
    () =>
      createRegistry({ handlers: [defineHandler(server, Number), defineHandler(server, Number)] }),
    /Duplicate native API route ID/,
  );
  assert.throws(
    () => defineRoute({ id: '../order', exposure: 'local', input, output }),
    /Invalid native API route ID/,
  );
  assert.equal(
    (await dispatch(registry, { transport: 'local', routeId: server.id })).error.code,
    'NOT_FOUND',
  );
  assert.equal(
    (await dispatch(registry, { transport: 'http', routeId: local.id })).error.code,
    'NOT_FOUND',
  );
  assert.equal((await dispatch(registry, { transport: 'http', routeId: server.id })).value, 2);
  assert.equal((await dispatch(registry, { transport: 'local', routeId: local.id })).value, 2);
  assert.equal((await dispatch(registry)).error.code, 'FORBIDDEN');
});

test('native API isolates concurrent scope lifetime and disposes cancelled work once', async () => {
  const started = deferred();
  const aborted = deferred();
  const disposed = [];
  const registry = createRegistry({
    handlers: [
      defineHandler(route, async (input, ctx) => {
        ctx.services.value = Number(input);
        if (input === '2') {
          started.resolve();
          try {
            await delay(60_000, null, { signal: ctx.signal });
          } catch {
            assert.equal(ctx.signal.aborted, true);
            aborted.resolve();
            throw ctx.signal.reason;
          }
        }
        return ctx.services.value;
      }),
    ],
    authorize: () => true,
    createScope: (ctx) => ({
      services: {},
      dispose() {
        disposed.push(ctx.requestId);
      },
    }),
  });
  const controller = new AbortController();
  const pending = dispatch(registry, { requestId: 'slow', signal: controller.signal });
  await started.promise;
  assert.equal((await dispatch(registry, { requestId: 'fast', input: '3' })).value, 3);
  assert.deepEqual(disposed, ['fast']);
  controller.abort();
  assert.equal((await pending).error.code, 'CANCELLED');
  await aborted.promise;
  await delay(1);
  assert.deepEqual(disposed, ['fast', 'slow']);
  assert.equal(
    (await dispatch(registry, { requestId: 'timed', timeoutMs: 5 })).error.code,
    'DEADLINE_EXCEEDED',
  );
  await delay(1);
  assert.deepEqual(disposed, ['fast', 'slow', 'timed']);
  assert.equal(
    (await dispatch(registry, { requestId: 'late', signal: controller.signal })).error.code,
    'CANCELLED',
  );
  assert.equal((await dispatch(registry, { timeoutMs: 0 })).error.code, 'INVALID_INPUT');
});

test('native API registry replacement pins in-flight work and disposes abandoned scopes', async () => {
  const started = deferred();
  const abortableStarted = deferred();
  const release = deferred();
  const abandoned = deferred();
  const retired = defineRoute({ id: 'order.retired', exposure: 'local', input, output });
  const slot = createRegistrySlot(
    createRegistry({
      handlers: [
        defineHandler(route, async (value, ctx) => {
          if (value === 'abort') {
            abortableStarted.resolve();
            await delay(60_000, null, { signal: ctx.signal });
          }
          started.resolve();
          await release.promise;
          return 1;
        }),
        defineHandler(retired, () => 3),
      ],
      authorize: () => true,
      createScope: (ctx) => ({
        services: {},
        dispose() {
          if (ctx.requestId === 'abandoned') abandoned.resolve();
        },
      }),
    }),
  );
  const client = clientOf(slot);
  const first = client.amount('1', { authorization });
  const controller = new AbortController();
  const abortable = dispatch(slot, {
    requestId: 'abandoned',
    input: 'abort',
    signal: controller.signal,
  });
  await Promise.all([started.promise, abortableStarted.promise]);
  assert.equal(slot.generation, 1);
  assert.equal((await dispatch(slot, { routeId: retired.id })).value, 3);
  slot.replace(
    createRegistry({ handlers: [defineHandler(route, () => 2)], authorize: () => true }),
  );
  assert.equal(slot.generation, 2);
  assert.equal((await client.amount('2', { authorization })).value, 2);
  assert.equal((await dispatch(slot, { routeId: retired.id })).error.code, 'NOT_FOUND');
  controller.abort();
  assert.equal((await abortable).error.code, 'CANCELLED');
  await abandoned.promise;
  release.resolve();
  assert.equal((await first).value, 1);
});

test('HTTP registry dispatch tracks cancelled work through scope cleanup', async () => {
  const started = deferred();
  const release = deferred();
  let disposed = false;
  const registry = createRegistry({
    handlers: [
      defineHandler(route, async () => {
        started.resolve();
        await release.promise;
        return 1;
      }),
    ],
    authorize: () => true,
    createScope: () => ({
      services: undefined,
      dispose() {
        disposed = true;
      },
    }),
  });
  const controller = new AbortController();
  let settled = false;
  const result = dispatch(registry, { transport: 'http', signal: controller.signal }).then(
    (value) => {
      settled = true;
      return value;
    },
  );
  await started.promise;
  controller.abort();
  await delay(1);
  assert.equal(settled, false);
  assert.equal(disposed, false);
  release.resolve();
  assert.equal((await result).error.code, 'CANCELLED');
  assert.equal(disposed, true);
});

test('native API HTTP clients require HTTPS for remote origins', () => {
  for (const origin of [
    'https://orders.example.test',
    'http://127.0.0.1:8080',
    'http://127.10.0.1',
    'http://[::1]:8080',
  ]) {
    assert.equal(typeof createHttpTransport(origin), 'function');
  }
  for (const origin of [
    'http://orders.example.test',
    'http://127.example.test',
    'http://localhost',
    'file:///',
  ]) {
    assert.throws(
      () => createHttpTransport(origin),
      /requires an HTTPS origin or a loopback IP origin/,
    );
  }
  assert.throws(() => createHttpTransport('invalid'), /Invalid native API origin/);
});

test('native API HTTP transport sends the route envelope and maps responses and aborts', async (t) => {
  const seen = [];
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => {
      body += chunk;
    });
    request.on('end', () => {
      seen.push({ url: request.url, method: request.method, headers: request.headers, body });
      const send = (status, value) => {
        response.writeHead(status, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify(value));
      };
      if (request.url === '/api/orders.total') send(200, { ok: true, value: { total: 3 } });
      else if (request.url === '/api/orders.denied')
        send(403, { ok: false, error: { code: 'FORBIDDEN', message: 'no' } });
      else if (request.url === '/api/orders.moved')
        response.writeHead(302, { Location: '/api/orders.total' }).end();
      else if (request.url === '/api/orders.garbage')
        send(200, { ok: false, error: { code: 'X' } });
      // orders.slow never answers, so only the caller's deadline or signal ends it.
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const call = createHttpTransport(`http://127.0.0.1:${server.address().port}`);

  assert.deepEqual(
    await call('orders.total', { items: [1, 2] }, { authorization: 'Bearer t', timeoutMs: 5000 }),
    { ok: true, value: { total: 3 } },
  );
  assert.equal(seen[0].method, 'POST');
  assert.equal(seen[0].body, '{"items":[1,2]}');
  assert.equal(seen[0].headers['content-type'], 'application/json');
  assert.equal(seen[0].headers.authorization, 'Bearer t');
  assert.equal(seen[0].headers['x-joinbud-timeout-ms'], '5000');

  assert.equal((await call('orders.denied', {})).error.code, 'FORBIDDEN');
  assert.equal((await call('orders.moved', {})).error.code, 'UNAVAILABLE');
  assert.equal((await call('orders.garbage', {})).error.code, 'UNAVAILABLE');
  assert.equal((await call('orders.total', 1n)).error.code, 'INVALID_INPUT');
  assert.equal((await call('orders.slow', {}, { timeoutMs: 20 })).error.code, 'DEADLINE_EXCEEDED');
  const controller = new AbortController();
  const pending = call('orders.slow', {}, { signal: controller.signal });
  controller.abort();
  assert.equal((await pending).error.code, 'CANCELLED');
});
