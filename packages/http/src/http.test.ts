import { expect, test } from 'bun:test';
import { createHttpClient } from '@joinbud/http';

test('separate clients decode isolated request headers through standard fetch and ordered interceptors', async () => {
  const seen: string[] = [];
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: async (req) => {
      await Bun.sleep(2);
      return Response.json({
        tenant: req.headers.get('x-tenant'),
        marker: req.headers.get('x-mark'),
      });
    },
  });
  try {
    function client(tenant: string) {
      return createHttpClient({
        baseUrl: server.url,
        headers: () => ({ 'x-tenant': tenant }),
        interceptors: [
          async (req, next) => {
            seen.push(`${tenant} enter`);
            req.headers.set('x-mark', 'yes');
            const result = await next(req);
            seen.push(`${tenant} exit`);
            return result;
          },
        ],
      });
    }
    const parse = async (r: Response) => (await r.json()) as { tenant: string; marker: string };
    const [alice, bob] = await Promise.all([
      client('A').request('/record', { decode: parse }),
      client('B').request('/record', { decode: parse }),
    ]);
    expect(alice).toEqual({ tenant: 'A', marker: 'yes' });
    expect(bob).toEqual({ tenant: 'B', marker: 'yes' });
    expect(seen.indexOf('A enter')).toBeLessThan(seen.indexOf('A exit'));
  } finally {
    await server.stop(true);
  }
});
test('abort and cross-origin targets do not call the transport; non-success responses bypass the decoder', async () => {
  let calls = 0,
    decoded = 0;
  const client = createHttpClient({
    baseUrl: 'https://example.test/base/',
    fetch: async () => {
      calls++;
      return new Response(null, { status: 403 });
    },
  });
  const decode = () => ++decoded;
  await expect(client.request('https://other.test/', { decode })).rejects.toThrow('client origin');
  const controller = new AbortController();
  controller.abort();
  await expect(client.request('x', { decode, signal: controller.signal })).rejects.toThrow();
  expect(calls).toBe(0);
  await expect(client.request('x', { decode })).rejects.toThrow('HTTP 403');
  expect(decoded).toBe(0);
});

test('aborting an in-flight network request prevents decoding', async () => {
  let accepted!: () => void;
  const started = new Promise<void>((resolve) => {
    accepted = resolve;
  });
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: (req) => {
      accepted();
      return new Promise<Response>((resolve) =>
        req.signal.addEventListener('abort', () => resolve(new Response(null, { status: 204 })), {
          once: true,
        }),
      );
    },
  });
  const ctrl = new AbortController();
  let decoded = false;
  try {
    const read = createHttpClient({ baseUrl: server.url }).request('/pending', {
      signal: ctrl.signal,
      decode: () => {
        decoded = true;
      },
    });
    await started;
    ctrl.abort();
    await expect(read).rejects.toThrow();
    expect(decoded).toBe(false);
  } finally {
    ctrl.abort();
    await server.stop(true);
  }
});
