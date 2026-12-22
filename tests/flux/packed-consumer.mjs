import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { createFluxClient } from '@joinbud/flux';
import { createHttpClient } from '@joinbud/http';

// The fixture CA is supplied only to Flux. A fallback to global Fetch must fail visibly.
globalThis.fetch = () => {
  throw new Error('The installed Flux addon must handle the request');
};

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
      const deadline = Date.now() + 5_000;
      while ((await count('/stall-body')) === previousStalls) {
        assert(Date.now() < deadline, 'The fixture did not start sending the response body');
        await wait(20);
      }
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
  } finally {
    for (const client of clients) client.close();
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
