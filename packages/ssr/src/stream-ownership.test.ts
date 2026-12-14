import { expect, test } from 'bun:test';
import { bindRequestStream, createRequestScope } from './server';

test('the adapter releases its upstream reader on completion, failure, cancellation and request abort', async () => {
  for (const path of ['finish', 'error', 'cancel', 'abort'] as const) {
    const abort = new AbortController();
    const scope = createRequestScope(abort.signal);
    let cancelled = 0;
    const upstream = new ReadableStream<Uint8Array>({
      start(c) {
        if (path === 'finish') c.close();
        if (path === 'error') c.error(new Error('renderer stopped'));
      },
      cancel() {
        cancelled++;
      },
    });
    const response = bindRequestStream(scope, upstream);
    expect(upstream.locked).toBe(true);
    if (path === 'cancel') await response.cancel('gone');
    else if (path === 'abort') {
      abort.abort(new Error('gone'));
      await expect(new Response(response).arrayBuffer()).rejects.toThrow('gone');
    } else if (path === 'error')
      await expect(new Response(response).arrayBuffer()).rejects.toThrow('renderer stopped');
    else await new Response(response).arrayBuffer();
    await scope.close();
    expect(upstream.locked).toBe(false);
    expect(scope.signal.aborted).toBe(true);
    expect(cancelled).toBe(path === 'cancel' || path === 'abort' ? 1 : 0);
  }
});
test('an already locked upstream fails before binding and closes only the new request owner', async () => {
  const scope = createRequestScope(new AbortController().signal);
  const upstream = new ReadableStream<Uint8Array>();
  const original = upstream.getReader();
  expect(() => bindRequestStream(scope, upstream)).toThrow();
  await scope.close();
  expect(scope.signal.aborted).toBe(true);
  expect(upstream.locked).toBe(true);
  original.releaseLock();
});
