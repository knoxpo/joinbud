import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { token } from '@joinbud/di';
import { createRequestScope, renderRequestStream } from '@joinbud/ssr/server';
import { Suspense, use } from 'react';
import { renderToReadableStream } from 'react-dom/server.edge';

const identity = token<string>('benchmark viewer');
function Page({ label }: { label: string }) {
  return (
    <main>
      <h1>{label}</h1>
      <p>Personalized order</p>
    </main>
  );
}
function Delayed({ pending }: { pending: Promise<string> }) {
  return <p>{use(pending)}</p>;
}
function backend(signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const done = () => {
      signal.removeEventListener('abort', cancel);
      resolve();
    };
    const timer = setTimeout(done, 2);
    const cancel = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      reject(signal.reason);
    };
    signal.addEventListener('abort', cancel, { once: true });
  });
}
export async function measureServer(variant: 'react' | 'joinbud', concurrency: number) {
  let opened = 0,
    closed = 0,
    duplicates = 0;
  const active = new Set<object>();
  const abortFinished = Promise.withResolvers<void>();
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request) {
      const label = new URL(request.url).pathname.slice(1);
      const owner =
        variant === 'joinbud'
          ? createRequestScope(request.signal, [{ provide: identity, useValue: label }])
          : undefined;
      const context = owner ?? { label, signal: request.signal };
      if (active.has(context)) duplicates++;
      active.add(context);
      opened++;
      function finish() {
        if (active.delete(context)) closed++;
      }
      if (owner) owner.signal.addEventListener('abort', finish, { once: true });
      try {
        if (label === 'cancelled') {
          let cleaned = false;
          const block = async (signal: AbortSignal) => {
            try {
              return await new Promise<string>((_, reject) =>
                signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
              );
            } finally {
              cleaned = true;
            }
          };
          const pending = owner ? owner.load(block) : block(context.signal);
          request.signal.addEventListener(
            'abort',
            async () => {
              try {
                await pending.catch(() => {});
                await owner?.close();
                assert(cleaned);
                finish();
                abortFinished.resolve();
              } catch (error) {
                abortFinished.reject(error);
              }
            },
            { once: true },
          );
          const element = (
            <main>
              <h1>Abort fixture</h1>
              <Suspense fallback={<p>Waiting for order</p>}>
                <Delayed pending={pending} />
              </Suspense>
            </main>
          );
          return new Response(
            owner
              ? await renderRequestStream(owner, element, () => {})
              : await renderToReadableStream(element, {
                  signal: context.signal,
                  onError: () => {},
                }),
          );
        }
        if (owner) await owner.load(backend);
        else await backend(context.signal);
        const element = <Page label={owner ? owner.injector.get(identity) : label} />;
        if (owner) return new Response(await renderRequestStream(owner, element));
        const stream = await renderToReadableStream(element, { signal: context.signal });
        return new Response(stream.pipeThrough(new TransformStream({ flush: finish })));
      } catch (error) {
        await owner?.close(error);
        finish();
        return new Response(null, { status: 499 });
      }
    },
  });
  async function batch() {
    const start = performance.now();
    const rows = await Promise.all(
      Array.from({ length: concurrency }, async (_, index) => {
        const label = `viewer-${index}`,
          begin = performance.now();
        const response = await fetch(`${server.url.origin}/${label}`),
          headers = performance.now();
        const html = await response.text(),
          end = performance.now();
        assert(response.ok);
        assert.equal(html, `<main><h1>${label}</h1><p>Personalized order</p></main>`);
        return { headerMs: headers - begin, finishMs: end - begin, html };
      }),
    );
    const batchMs = performance.now() - start;
    assert.equal(duplicates, 0);
    assert.equal(active.size, 0);
    assert.equal(opened, closed);
    const output = createHash('sha256')
      .update(rows.map((row) => row.html).join('\n'))
      .digest('hex');
    return {
      batchMs,
      opened: rows.length,
      output,
      requests: rows.map(({ headerMs, finishMs }) => ({ headerMs, finishMs })),
    };
  }
  try {
    const cold = await batch(),
      warm = await batch();
    assert.equal(opened, concurrency * 2);
    let cancelToCleanupMs: number | undefined;
    if (concurrency === 1) {
      const stop = new AbortController();
      const response = await fetch(`${server.url.origin}/cancelled`, { signal: stop.signal });
      assert(response.body);
      const shell = await response.body.getReader().read();
      assert.match(new TextDecoder().decode(shell.value), /Waiting for order/);
      const start = performance.now();
      stop.abort();
      const timer = AbortSignal.timeout(5000);
      await Promise.race([
        abortFinished.promise,
        new Promise((_, reject) =>
          timer.addEventListener('abort', () => reject(new Error('Cancellation timed out')), {
            once: true,
          }),
        ),
      ]);
      cancelToCleanupMs = performance.now() - start;
      assert.equal(active.size, 0);
      assert.equal(opened, closed);
    }
    return { cold, warm, cancelToCleanupMs };
  } finally {
    await server.stop(true);
  }
}
