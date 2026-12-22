import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { createFluxClient, createFluxCluster } from '@joinbud/flux';
import { createHttpClient } from '@joinbud/http';

// The fixture CA is supplied only to Flux. A fallback to global Fetch must fail visibly.
globalThis.fetch = () => {
  throw new Error('The installed Flux addon must handle the request');
};

async function waitForFixtureCount(count, path, minimum) {
  const deadline = Date.now() + 5_000;
  while ((await count(path)) < minimum) {
    assert(Date.now() < deadline, `The fixture did not observe ${path}`);
    await wait(20);
  }
}

async function verifyAbortDuringBody(fetch, count) {
  const previousStalls = await count('/stall-body');
  const controller = new AbortController();
  const cancelled = assert.rejects(fetch('/stall', { signal: controller.signal }), {
    code: 'ABORTED',
    mayHaveExecuted: false,
  });
  await Promise.all([
    cancelled,
    (async () => {
      await waitForFixtureCount(count, '/stall-body', previousStalls + 1);
      controller.abort();
    })(),
  ]);
  assert.equal(await (await fetch('/ok')).text(), 'flux ok');
}

async function verifyInterceptors(options, count) {
  const clients = [];
  function withInterceptors(...interceptors) {
    const client = createFluxClient({ ...options, interceptors });
    clients.push(client);
    return client.fetch;
  }

  try {
    const order = [];
    const ordered = withInterceptors(
      async (request, next) => {
        order.push('outer before');
        const headers = new Headers(request.headers);
        headers.set('content-type', 'application/json');
        const response = await next(new Request(request, { headers }));
        order.push('outer after');
        return response;
      },
      async (request, next) => {
        order.push('inner before');
        assert.equal(request.headers.get('content-type'), 'application/json');
        request.headers.set('content-type', 'application/problem+json');
        const response = await next(request);
        order.push('inner after');
        return response;
      },
    );
    const http = createHttpClient({ baseUrl: options.origin, fetch: ordered });
    const payload = { title: 'middleware' };
    const echoed = await http.request('/echo', {
      method: 'POST',
      body: JSON.stringify(payload),
      async decode(response) {
        assert.equal(response.headers.get('content-type'), 'application/problem+json');
        return response.json();
      },
    });
    assert.deepEqual(echoed, payload);
    assert.deepEqual(order, ['outer before', 'inner before', 'inner after', 'outer after']);

    const previousReads = await count('/ok');
    let forwardAfterReturn;
    const shortCircuit = withInterceptors((request, next) => {
      forwardAfterReturn = () => next(request);
      return new Response('intercepted', { status: 202 });
    });
    const insecure = new URL('/ok', options.origin);
    insecure.protocol = 'http:';
    await assert.rejects(shortCircuit(insecure), { code: 'POLICY_VIOLATION' });
    assert.equal(forwardAfterReturn, undefined);
    const synthetic = await shortCircuit('/ok');
    assert.equal(synthetic.status, 202);
    assert.equal(await synthetic.text(), 'intercepted');
    await assert.rejects(forwardAfterReturn(), { code: 'POLICY_VIOLATION' });
    assert.equal(await count('/ok'), previousReads);

    const wrongOrigin = withInterceptors((request, next) => {
      const url = new URL(request.url);
      url.hostname = '127.0.0.1';
      return next(new Request(url, { redirect: 'error' }));
    });
    await assert.rejects(wrongOrigin('/ok'), { code: 'POLICY_VIOLATION' });
    assert.equal(await count('/ok'), previousReads);

    const duplicate = withInterceptors(async (request, next) => {
      await next(request);
      return next(request);
    });
    const previousWrites = await count('/echo');
    await assert.rejects(duplicate('/echo', { method: 'POST', body: 'write' }), {
      code: 'POLICY_VIOLATION',
      mayHaveExecuted: true,
    });
    assert.equal(await count('/echo'), previousWrites + 1);

    const replaced = withInterceptors((request, next) =>
      next(new Request(request.url, { redirect: 'error' })),
    );
    await verifyAbortDuringBody(replaced, count);

    const requestOnly = createFluxClient({
      ...options,
      onRequest(request) {
        const headers = new Headers(request.headers);
        headers.set('authorization', 'Bearer flux-test-alpha');
        return new Request(request, { headers });
      },
    });
    clients.push(requestOnly);
    assert.equal(await (await requestOnly.fetch('/scope')).text(), 'alpha');

    const responseOnly = createFluxClient({
      ...options,
      async onResponse(response, request) {
        assert(response instanceof Response);
        assert.equal(response.status, 200);
        assert.equal(new URL(request.url).pathname, '/ok');
        return Response.json({ value: await response.text() }, { status: 201 });
      },
    });
    clients.push(responseOnly);
    const changed = await responseOnly.fetch('/ok');
    assert(changed instanceof Response);
    assert.equal(changed.status, 201);
    assert.match(changed.headers.get('content-type'), /^application\/json(?:;|$)/);
    assert.deepEqual(await changed.json(), { value: 'flux ok' });
  } finally {
    for (const client of clients) client.close();
  }
}

async function verifyCluster(options, count) {
  function intercept(request, next) {
    const path = new URL(request.url).pathname;
    if (path === '/expired-interceptor') {
      const finish = performance.now() + 40;
      while (performance.now() < finish) {
        // A synchronous interceptor can finish before an overdue timer runs.
      }
      return new Response('expired');
    }
    if (path === '/stall') return next(new Request(request, { method: 'POST' }));
    return next(request);
  }
  const cluster = createFluxCluster({
    clients: {
      catalog: options,
      orders: options,
      instrumented: { ...options, interceptors: [intercept] },
    },
    maxInFlight: 1,
    maxQueued: 1,
    maxSubscribersPerRequest: 3,
  });
  const alpha = cluster.scope({
    headersByClient: {
      catalog: { authorization: 'Bearer flux-test-alpha' },
      orders: { authorization: 'Bearer flux-test-orders' },
    },
  });
  const beta = cluster.scope({
    headersByClient: {
      catalog: { authorization: 'Bearer flux-test-beta' },
      orders: { authorization: 'Bearer flux-test-orders' },
    },
  });
  const share = { share: 'in-flight' };

  try {
    const beforeStream = await count('/stream');
    const controller = new AbortController();
    const cancelled = assert.rejects(
      alpha.fetch('catalog', '/stream', { ...share, signal: controller.signal }),
      { code: 'ABORTED', mayHaveExecuted: false },
    );
    const [responses] = await Promise.all([
      Promise.all([
        alpha.fetch('catalog', '/stream', share),
        alpha.fetch('catalog', '/stream', share),
      ]),
      cancelled,
      (async () => {
        await assert.rejects(alpha.fetch('catalog', '/stream', share), { code: 'RESOURCE_LIMIT' });
        await waitForFixtureCount(count, '/stream', beforeStream + 1);
        controller.abort();
      })(),
    ]);
    assert.notEqual(responses[0], responses[1]);
    assert.deepEqual(await Promise.all(responses.map((response) => response.text())), [
      'firstsecond',
      'firstsecond',
    ]);
    assert.equal(await count('/stream'), beforeStream + 1);

    const beforeCookies = await count('/ok');
    const [cookieResponse] = await Promise.all([
      alpha.fetch('catalog', '/ok', share),
      assert.rejects(alpha.fetch('catalog', '/ok', share), { code: 'POLICY_VIOLATION' }),
    ]);
    assert.equal(cookieResponse.headers.getSetCookie().length, 2);
    assert.equal(await count('/ok'), beforeCookies + 1);

    const scopeLabels = await Promise.all([
      alpha.fetch('catalog', '/scope', share),
      beta.fetch('catalog', '/scope', share),
    ]);
    assert.deepEqual(await Promise.all(scopeLabels.map((response) => response.text())), [
      'alpha',
      'beta',
    ]);
    assert.equal(await (await alpha.fetch('orders', '/scope')).text(), 'orders');

    const beforeInspect = await count('/inspect');
    const isolated = await Promise.all([
      alpha.fetch('orders', '/inspect', share),
      beta.fetch('orders', '/inspect', share),
    ]);
    assert.deepEqual(
      isolated.map((response) => response.status),
      [200, 200],
    );
    assert.equal(await count('/inspect'), beforeInspect + 2);

    const beforeInstrumented = await count('/inspect');
    await Promise.all([
      alpha.fetch('instrumented', '/inspect', share),
      alpha.fetch('instrumented', '/inspect', share),
    ]);
    assert.equal(await count('/inspect'), beforeInstrumented + 2);

    await assert.rejects(alpha.fetch('instrumented', '/expired-interceptor', { timeoutMs: 20 }), {
      code: 'TIMEOUT',
    });

    const beforeRewrite = await count('/stall-body');
    const rewrite = new AbortController();
    const rewrittenWrite = assert.rejects(
      alpha.fetch('instrumented', '/stall', { signal: rewrite.signal }),
      { code: 'ABORTED', mayHaveExecuted: true },
    );
    await Promise.all([
      rewrittenWrite,
      (async () => {
        await waitForFixtureCount(count, '/stall-body', beforeRewrite + 1);
        rewrite.abort();
      })(),
    ]);

    const beforeAbort = await count('/inspect');
    const early = new AbortController();
    await assert.rejects(
      alpha.fetch('catalog', '/inspect', {
        signal: early.signal,
        headers: {
          *[Symbol.iterator]() {
            early.abort();
            yield ['x-test', 'aborted'];
          },
        },
      }),
      { code: 'ABORTED', mayHaveExecuted: false },
    );
    assert.equal(await count('/inspect'), beforeAbort);

    const beforeOverrides = await count('/scope');
    const override = { ...share, headers: { authorization: 'Bearer flux-test-override' } };
    const overrides = await Promise.all([
      alpha.fetch('catalog', '/scope', override),
      alpha.fetch('catalog', '/scope', override),
    ]);
    assert.deepEqual(await Promise.all(overrides.map((response) => response.text())), [
      'override',
      'override',
    ]);
    assert.equal(await count('/scope'), beforeOverrides + 2);

    const beforeWrites = await count('/echo');
    const write = { ...share, method: 'POST', body: 'write' };
    const writes = await Promise.all([
      alpha.fetch('catalog', '/echo', write),
      alpha.fetch('catalog', '/echo', write),
    ]);
    assert.deepEqual(await Promise.all(writes.map((response) => response.text())), [
      'write',
      'write',
    ]);
    assert.equal(await count('/echo'), beforeWrites + 2);

    const beforeStalls = await count('/stall-body');
    const stalled = assert.rejects(alpha.fetch('catalog', '/stall'), { code: 'ABORTED' });
    await Promise.all([
      stalled,
      (async () => {
        await waitForFixtureCount(count, '/stall-body', beforeStalls + 1);
        const beforeSlow = await count('/slow');
        const timedOut = assert.rejects(beta.fetch('orders', '/slow', { timeoutMs: 100 }), {
          code: 'TIMEOUT',
          mayHaveExecuted: false,
        });
        await assert.rejects(beta.fetch('orders', '/inspect'), { code: 'RESOURCE_LIMIT' });
        await timedOut;
        assert.equal(await count('/slow'), beforeSlow);

        const beforeDrain = await count('/inspect');
        const admitted = beta.fetch('orders', '/inspect');
        assert.equal(await count('/inspect'), beforeDrain);
        alpha.close();
        assert.equal((await (await admitted).json()).path, '/inspect');
        assert.equal(await count('/inspect'), beforeDrain + 1);
      })(),
    ]);
  } finally {
    cluster.close();
  }
}

async function verifyClusterInterceptors(options, count) {
  const order = [];
  const cluster = createFluxCluster({
    clients: {
      catalog: {
        ...options,
        onRequest(request) {
          order.push('catalog request');
          assert.equal(request.headers.get('authorization'), 'Bearer flux-test-alpha');
          request.headers.set('authorization', 'Bearer flux-test-beta');
        },
        interceptors: [
          async (request, next) => {
            order.push('catalog before');
            assert.equal(request.headers.get('authorization'), 'Bearer flux-test-beta');
            const response = await next(request);
            order.push('catalog after');
            return response;
          },
        ],
        async onResponse(response, request) {
          order.push('catalog response');
          if (new URL(request.url).pathname === '/scope') {
            assert(response instanceof Response);
            assert.equal(response.status, 200);
            return Response.json({ label: await response.text() }, { status: 203 });
          }
        },
      },
      orders: options,
    },
    maxInFlight: 1,
    maxQueued: 1,
    onRequest(request, { client }) {
      order.push(`cluster ${client} request`);
      request.headers.set(
        'authorization',
        client === 'catalog' ? 'Bearer flux-test-alpha' : 'Bearer flux-test-orders',
      );
    },
    interceptors: [
      async (request, next, { client }) => {
        order.push(`cluster ${client} before`);
        if (new URL(request.url).pathname === '/redirect') {
          return new Response('served by cluster interceptor', { status: 202 });
        }
        assert.equal(
          request.headers.get('authorization'),
          client === 'catalog' ? 'Bearer flux-test-alpha' : 'Bearer flux-test-orders',
        );
        const response = await next(request);
        order.push(`cluster ${client} after`);
        return response;
      },
    ],
    onResponse(response, request, { client }) {
      order.push(`cluster ${client} response`);
      if (client === 'catalog' && new URL(request.url).pathname === '/scope') {
        assert.equal(response.status, 203);
        response.headers.set('x-flux-hook', 'cluster');
      }
    },
  });
  const scope = cluster.scope();

  try {
    const catalog = await scope.fetch('catalog', '/scope');
    assert(catalog instanceof Response);
    assert.equal(catalog.status, 203);
    assert.match(catalog.headers.get('content-type'), /^application\/json(?:;|$)/);
    assert.equal(catalog.headers.get('x-flux-hook'), 'cluster');
    assert.deepEqual(await catalog.json(), { label: 'beta' });
    assert.equal(await (await scope.fetch('orders', '/scope')).text(), 'orders');
    assert.deepEqual(order, [
      'cluster catalog request',
      'cluster catalog before',
      'catalog request',
      'catalog before',
      'catalog after',
      'catalog response',
      'cluster catalog after',
      'cluster catalog response',
      'cluster orders request',
      'cluster orders before',
      'cluster orders after',
      'cluster orders response',
    ]);

    order.length = 0;
    const beforeRedirect = await count('/redirect');
    const synthetic = await scope.fetch('catalog', '/redirect');
    assert.equal(synthetic.status, 202);
    assert.equal(await synthetic.text(), 'served by cluster interceptor');
    assert.deepEqual(order, [
      'cluster catalog request',
      'cluster catalog before',
      'cluster catalog response',
    ]);
    assert.equal(await count('/redirect'), beforeRedirect);

    for (const client of ['catalog', 'orders']) {
      const beforeInspect = await count('/inspect');
      await Promise.all([
        scope.fetch(client, '/inspect', { share: 'in-flight' }),
        scope.fetch(client, '/inspect', { share: 'in-flight' }),
      ]);
      assert.equal(await count('/inspect'), beforeInspect + 2);
    }
  } finally {
    cluster.close();
  }

  for (const hookOptions of [
    { clients: { catalog: options }, onRequest: () => undefined },
    { clients: { catalog: { ...options, onResponse: () => undefined } } },
  ]) {
    const hooked = createFluxCluster({ ...hookOptions, maxInFlight: 1, maxQueued: 1 });
    try {
      const standalone = hooked.scope();
      const beforeInspect = await count('/inspect');
      await Promise.all([
        standalone.fetch('catalog', '/inspect', { share: 'in-flight' }),
        standalone.fetch('catalog', '/inspect', { share: 'in-flight' }),
      ]);
      assert.equal(await count('/inspect'), beforeInspect + 2);
    } finally {
      hooked.close();
    }
  }
}

async function verifyInterceptorObjects(options, count) {
  const order = [];
  const errors = [];
  const requestFailure = new Error('request hook failed');
  const responseFailure = new Error('response hook failed');
  const cluster = createFluxCluster({
    clients: {
      catalog: {
        ...options,
        interceptors: [
          {
            onRequest(request) {
              order.push('catalog request');
              if (new URL(request.url).searchParams.get('failure') === 'request') {
                throw requestFailure;
              }
              assert.equal(request.headers.get('authorization'), 'Bearer flux-test-alpha');
              const headers = new Headers(request.headers);
              headers.set('authorization', 'Bearer flux-test-beta');
              return new Request(request, { headers });
            },
            onResponse(response, request) {
              order.push(`catalog response ${response.status}`);
              if (new URL(request.url).searchParams.get('failure') === 'response') {
                return Promise.reject(responseFailure);
              }
            },
            onError(error, request) {
              order.push('catalog error');
              errors.push(error);
              if (new URL(request.url).pathname === '/redirect') {
                assert.equal(error.code, 'POLICY_VIOLATION');
                return new Response('recovered downstream error', { status: 202 });
              }
              if (error === responseFailure) {
                return new Response('recovered response hook', { status: 203 });
              }
            },
          },
        ],
      },
    },
    interceptors: [
      {
        onRequest(request, { client }) {
          order.push(`cluster ${client} request`);
          request.headers.set('authorization', 'Bearer flux-test-alpha');
        },
        onResponse(response, _request, { client }) {
          order.push(`cluster ${client} response ${response.status}`);
          response.headers.set('x-flux-object', client);
        },
        onError(error, _request, { client }) {
          order.push(`cluster ${client} error`);
          errors.push(error);
        },
      },
      async (request, next, { client }) => {
        order.push(`cluster ${client} before`);
        const response = await next(request);
        order.push(`cluster ${client} after`);
        return response;
      },
    ],
  });
  const scope = cluster.scope();

  try {
    assert.equal(await (await scope.fetch('catalog', '/scope')).text(), 'beta');
    assert.deepEqual(order, [
      'cluster catalog request',
      'cluster catalog before',
      'catalog request',
      'catalog response 200',
      'cluster catalog after',
      'cluster catalog response 200',
    ]);

    order.length = 0;
    const missing = await scope.fetch('catalog', '/missing');
    assert.equal(missing.status, 404);
    assert.equal(await missing.text(), 'not found');
    assert(order.includes('catalog response 404'));
    assert(order.includes('cluster catalog response 404'));
    assert.equal(errors.length, 0);

    order.length = 0;
    const recovered = await scope.fetch('catalog', '/redirect');
    assert.equal(recovered.status, 202);
    assert.equal(recovered.headers.get('x-flux-object'), 'catalog');
    assert.equal(await recovered.text(), 'recovered downstream error');
    assert.deepEqual(order.slice(-3), [
      'catalog error',
      'cluster catalog after',
      'cluster catalog response 202',
    ]);
    assert.equal(errors.length, 1);

    const beforeRequestFault = await count('/scope');
    await assert.rejects(
      scope.fetch('catalog', '/scope?failure=request'),
      (error) => error === requestFailure,
    );
    assert.deepEqual(errors.slice(1), [requestFailure, requestFailure]);
    assert.equal(await count('/scope'), beforeRequestFault);

    const recoveredHook = await scope.fetch('catalog', '/scope?failure=response');
    assert.equal(recoveredHook.status, 203);
    assert.equal(recoveredHook.headers.get('x-flux-object'), 'catalog');
    assert.equal(await recoveredHook.text(), 'recovered response hook');
    assert.equal(errors.length, 4);
    assert.equal(errors[3], responseFailure);
  } finally {
    cluster.close();
  }
}

async function verifyPlainGetLifetime(options, count) {
  for (const tlsProvider of ['aws-lc', 'openssl']) {
    const timed = createFluxClient({ ...options, tlsProvider, totalTimeoutMs: 250 });
    const closing = createFluxClient({ ...options, tlsProvider, maxInFlight: 2 });
    try {
      assert.equal((await timed.request('/ok')).text(), 'flux ok');
      await Promise.all([
        assert.rejects(timed.request('/stall'), { code: 'TIMEOUT', mayHaveExecuted: false }),
        assert.rejects(timed.request('/ok'), { code: 'RESOURCE_LIMIT' }),
        assert.rejects(timed.fetch('/ok'), { code: 'RESOURCE_LIMIT' }),
      ]);
      assert.equal((await timed.request('/ok')).text(), 'flux ok');

      const before = await count('/stall-body');
      const abort = { code: 'ABORTED', mayHaveExecuted: false };
      await Promise.all([
        assert.rejects(closing.request('/stall?first'), abort),
        assert.rejects(closing.request('/stall?second'), abort),
        (async () => {
          try {
            await waitForFixtureCount(count, '/stall-body', before + 2);
          } finally {
            closing.close();
          }
        })(),
      ]);
      await assert.rejects(closing.request('/ok'), abort);
    } finally {
      timed.close();
      closing.close();
    }
  }
}

async function verifyDirectRequest(options, client, count) {
  const requestDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'Request');
  const headersDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'Headers');
  assert(requestDescriptor?.configurable && headersDescriptor?.configurable);
  const noWebObjects = {
    configurable: true,
    get() {
      throw new Error('Plain request options must not initialize Web request objects');
    },
  };
  let raw;
  try {
    Object.defineProperty(globalThis, 'Request', noWebObjects);
    Object.defineProperty(globalThis, 'Headers', noWebObjects);
    raw = await client.request('/echo', {
      method: 'post',
      headers: { 'content-type': 'application/octet-stream' },
      body: new Uint8Array([0, 42, 255]),
    });
  } finally {
    Object.defineProperty(globalThis, 'Request', requestDescriptor);
    Object.defineProperty(globalThis, 'Headers', headersDescriptor);
  }
  assert.equal(raw.ok, true);
  assert(Buffer.isBuffer(raw.body));
  assert.deepEqual([...raw.body], [0, 42, 255]);
  assert.equal(raw.headers.get('content-type'), 'application/octet-stream');
  assert.equal((await client.request('/inspect')).json().method, 'GET');
  for (const send of [client.request, client.fetch]) {
    const { headers } = await send('/ok');
    assert.equal(headers.get('x-flux-header-bytes'), '\x80\x85caf\xe9\xc3\xa9\xff');
    assert.deepEqual(headers.getSetCookie(), ['first=1; Path=/', 'second=2; Path=/']);
  }
  assert.equal((await client.request('/ok', { method: 'HEAD' })).body.length, 0);

  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('streamed input'));
      controller.close();
    },
  });
  assert.equal(
    (await client.request('/echo', { method: 'PATCH', body: stream })).text(),
    'streamed input',
  );
  await assert.rejects(client.request('/ok', { body: 'GET body' }), { code: 'INVALID_REQUEST' });
  await assert.rejects(client.request('https://example.invalid/'), { code: 'POLICY_VIOLATION' });
  await assert.rejects(client.request('/redirect'), { code: 'POLICY_VIOLATION' });
  await assert.rejects(client.request('/ok', { headers: { Host: 'localhost' } }), {
    code: 'POLICY_VIOLATION',
  });
  await assert.rejects(client.request('/ok', { headers: { 'x-test': 'one\r\ntwo' } }), {
    code: 'INVALID_REQUEST',
  });
  await assert.rejects(client.request('/large'), { code: 'RESOURCE_LIMIT' });
  await verifyAbortDuringBody(client.request, count);

  const intercepted = createFluxClient({
    ...options,
    maxResponseBytes: 64,
    onRequest(request) {
      if (new URL(request.url).pathname === '/echo') {
        return new Request(request.url, {
          method: 'POST',
          body: 'changed by hook',
          redirect: 'error',
        });
      }
    },
    onResponse() {
      return new Response('x'.repeat(128));
    },
    onError(error) {
      if (error.code === 'POLICY_VIOLATION') return new Response('recovered', { status: 409 });
    },
  });
  try {
    const before = await count('/echo');
    await assert.rejects(intercepted.request('/echo'), {
      code: 'RESOURCE_LIMIT',
      mayHaveExecuted: true,
    });
    assert.equal(await count('/echo'), before + 1);
    const recovered = await intercepted.request('/redirect');
    assert.equal(recovered.status, 409);
    assert.equal(recovered.text(), 'recovered');
  } finally {
    intercepted.close();
  }
}

async function verifyDirectCluster(options, count) {
  const cluster = createFluxCluster({ clients: { catalog: options }, maxInFlight: 1 });
  const scope = cluster.scope({
    headersByClient: { catalog: { authorization: 'Bearer flux-test-alpha' } },
  });
  try {
    const before = await count('/scope');
    const share = { share: 'in-flight' };
    const [first, second, web] = await Promise.all([
      scope.request('catalog', '/scope', share),
      scope.request('catalog', '/scope', share),
      scope.fetch('catalog', '/scope', share),
    ]);
    assert.equal(await count('/scope'), before + 1);
    assert.equal(first.text(), 'alpha');
    first.body[0] = 0;
    assert.equal(second.text(), 'alpha');
    assert.equal(await web.text(), 'alpha');
  } finally {
    cluster.close();
  }

  let cancelled = 0;
  const hooked = createFluxCluster({
    clients: {
      catalog: {
        ...options,
        onResponse(response, request) {
          if (new URL(request.url).pathname !== '/stalling-hook') return response;
          return new Response(
            new ReadableStream({
              cancel() {
                cancelled += 1;
              },
            }),
          );
        },
      },
    },
    onRequest(_request, { client }) {
      assert.equal(client, 'catalog');
    },
    maxInFlight: 1,
  });
  const hookedScope = hooked.scope();
  try {
    const stalled = hookedScope.request('catalog', '/stalling-hook', { timeoutMs: 250 });
    await assert.rejects(stalled, { code: 'TIMEOUT' });
    assert.equal(cancelled, 1);
    assert.equal((await hookedScope.request('catalog', '/ok')).text(), 'flux ok');
  } finally {
    hooked.close();
  }
}

async function verifyTlsProviders(options, protocol) {
  const { origin } = options;
  const openssl = createFluxClient({ ...options, tlsProvider: 'openssl' });
  const aws = createFluxClient({ ...options, tlsProvider: 'aws-lc' });
  const untrusted = createFluxClient({ origin, tlsProvider: 'openssl' });
  const wrongName = new URL(origin);
  wrongName.hostname = '127.0.0.1';
  const invalidHostname = createFluxClient({
    ...options,
    origin: wrongName.href,
    tlsProvider: 'openssl',
  });
  const cluster = createFluxCluster({
    clients: {
      aws: { ...options, tlsProvider: 'aws-lc' },
      bundled: { ...options, tlsProvider: 'openssl' },
    },
  });
  const scope = cluster.scope();
  try {
    const [direct, web] = await Promise.all([openssl.request('/ok'), aws.fetch('/ok')]);
    const version = protocol === 'h1' ? 'HTTP/1.1' : 'HTTP/2.0';
    assert.equal(direct.headers.get('x-http-version'), version);
    assert.equal(web.headers.get('x-http-version'), version);
    assert.notEqual(direct.headers.get('x-connection-id'), web.headers.get('x-connection-id'));
    assert.equal(direct.text(), 'flux ok');
    assert.equal(await web.text(), 'flux ok');

    const [first, second] = await Promise.all([
      scope.request('aws', '/ok', { share: 'in-flight' }),
      scope.request('bundled', '/ok', { share: 'in-flight' }),
    ]);
    assert.equal(first.text(), 'flux ok');
    assert.equal(second.text(), 'flux ok');
    assert.notEqual(first.headers.get('x-connection-id'), second.headers.get('x-connection-id'));

    await assert.rejects(untrusted.request('/ok'), { code: 'NETWORK' });
    await assert.rejects(invalidHostname.request('/ok'), { code: 'NETWORK' });
    assert.throws(() => createFluxClient({ ...options, tlsProvider: 'ring' }), {
      code: 'INVALID_CONFIGURATION',
    });
    assert.throws(
      () =>
        createFluxClient({
          ...options,
          privateCaPem: 'invalid PEM',
          tlsProvider: 'openssl',
        }),
      { code: 'INVALID_CONFIGURATION' },
    );
    openssl.close();
    assert.equal((await aws.request('/ok')).text(), 'flux ok');
  } finally {
    cluster.close();
    for (const client of [aws, openssl, untrusted, invalidHostname]) client.close();
  }
}

async function verify({ protocol, origin, caPem }) {
  const request = (path, init) =>
    new Request(new URL(path, origin), { redirect: 'error', ...init });
  const options = { origin, privateCaPem: caPem, maxResponseBytes: 4_096, maxInFlight: 1 };
  const client = createFluxClient(options);
  const observer = createFluxClient(options);
  const untrusted = createFluxClient({ origin });
  const count = async (path) => {
    const response = await observer.fetch(request(`/count?path=${path}`));
    assert.equal(response.status, 200);
    const total = Number(await response.text());
    assert(Number.isSafeInteger(total) && total >= 0);
    return total;
  };

  try {
    const direct = await client.fetch('/ok');
    assert(direct instanceof Response);
    assert.equal(direct.status, 200);
    assert.equal(direct.headers.get('x-http-version'), protocol === 'h1' ? 'HTTP/1.1' : 'HTTP/2.0');
    assert.deepEqual(direct.headers.getSetCookie(), ['first=1; Path=/', 'second=2; Path=/']);
    assert.equal(await direct.text(), 'flux ok');

    const payload = { id: 42, name: 'JoinBud' };
    const posted = await client.fetch(new URL('/echo', origin), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    assert.equal(posted.status, 200);
    assert.equal(posted.headers.get('content-type'), 'application/json');
    assert.deepEqual(await posted.json(), payload);

    const http = createHttpClient({ baseUrl: origin, fetch: client.fetch });
    const echoed = await http.request('/echo', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      async decode(response) {
        assert.equal(response.headers.get('content-type'), 'application/json');
        return response.json();
      },
    });
    assert.deepEqual(echoed, payload);

    await assert.rejects(untrusted.fetch(request('/ok')), {
      code: 'NETWORK',
      mayHaveExecuted: false,
    });
    const wrongOrigin = new URL('/ok', origin);
    wrongOrigin.hostname = '127.0.0.1';
    await assert.rejects(client.fetch(wrongOrigin), { code: 'POLICY_VIOLATION' });
    const previousReads = await count('/ok');
    await assert.rejects(client.fetch('/redirect'), { code: 'POLICY_VIOLATION' });
    assert.equal(await count('/ok'), previousReads);
    await assert.rejects(client.fetch('/redirect', { redirect: 'follow' }), {
      code: 'UNSUPPORTED_CAPABILITY',
    });
    await assert.rejects(client.fetch(request('/large')), { code: 'RESOURCE_LIMIT' });

    await verifyAbortDuringBody(client.fetch, count);

    const previousWrites = await count('/unknown');
    await assert.rejects(client.fetch(request('/unknown', { method: 'POST', body: 'write' })), {
      code: 'OUTCOME_UNKNOWN',
      mayHaveExecuted: true,
    });
    assert.equal(await count('/unknown'), previousWrites + 1);

    await verifyInterceptors(options, count);
    await verifyCluster(options, count);
    await verifyClusterInterceptors(options, count);
    await verifyInterceptorObjects(options, count);
    await verifyDirectRequest(options, client, count);
    await verifyPlainGetLifetime(options, count);
    await verifyDirectCluster(options, count);
    await verifyTlsProviders(options, protocol);
  } finally {
    untrusted.close();
    observer.close();
    client.close();
  }
}

assert.equal(process.platform, 'darwin');
assert.equal(process.arch, 'arm64');
for (const config of JSON.parse(process.env.JOINBUD_FLUX_FIXTURES)) await verify(config);
console.log(
  `Flux packed consumer passed on ${process.versions.bun ? `Bun ${process.versions.bun}` : `Node.js ${process.versions.node}`} (macOS arm64)`,
);
