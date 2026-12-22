import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { createFluxClient } from '@joinbud/flux';
import { createHttpClient } from '@joinbud/http';

// The fixture CA is supplied only to Flux. A fallback to global Fetch must fail visibly.
globalThis.fetch = () => {
  throw new Error('The installed Flux addon must handle the request');
};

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

    const previousStalls = await count('/stall-body');
    const controller = new AbortController();
    const cancelled = assert.rejects(client.fetch('/stall', { signal: controller.signal }), {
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
    assert.equal(await (await client.fetch(request('/ok'))).text(), 'flux ok');

    const previousWrites = await count('/unknown');
    await assert.rejects(client.fetch(request('/unknown', { method: 'POST', body: 'write' })), {
      code: 'OUTCOME_UNKNOWN',
      mayHaveExecuted: true,
    });
    assert.equal(await count('/unknown'), previousWrites + 1);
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
