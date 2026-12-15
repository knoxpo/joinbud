import { createInjector, type Injector, type Provider } from '@joinbud/di';
import type { ReactNode } from 'react';

/** A request's isolated, inactive dependency and explicit loader lifetime. */
export interface RequestScope {
  /** Independent request root. Read captured services through this injector. */
  readonly injector: Injector;
  /** Aborted on network abort, stream failure or final request completion. */
  readonly signal: AbortSignal;
  /** Start explicitly owned work and keep its cleanup inside the injector lifetime.
   * @typeParam T - Loader result.
   * @param run - Work which observes the request signal, including asynchronous cleanup.
   */
  load<T>(run: (signal: AbortSignal) => Promise<T>): Promise<T>;
  /** Stop owned work, await its settlement and release the injector once.
   * @param reason - Optional original network or rendering failure.
   */
  close(reason?: unknown): Promise<void>;
}

/** Create a per-request root without activating any UI effects.
 * @param signal - Cancellation signal supplied by the host request.
 * @param providers - Request-specific authentication, resource or application registrations.
 * @returns A scope to keep through response completion and outstanding loader cleanup.
 */
export function createRequestScope(
  signal: AbortSignal,
  providers: readonly Provider[] = [],
): RequestScope {
  const injector = createInjector({ providers }),
    controller = new AbortController(),
    tasks = new Set<Promise<unknown>>();
  let closing: Promise<void> | undefined;
  function close(reason?: unknown) {
    if (closing) return closing;
    signal.removeEventListener('abort', onAbort);
    // Publish completion before abort listeners can reenter close.
    closing = Promise.resolve().then(async () => {
      await Promise.allSettled([...tasks]);
      injector.dispose();
    });
    controller.abort(reason);
    return closing;
  }
  function onAbort() {
    // EventTarget cannot await cleanup. The original promise remains observable through close().
    void close(signal.reason).catch(() => {});
  }
  if (signal.aborted) onAbort();
  else signal.addEventListener('abort', onAbort, { once: true });
  return {
    injector,
    signal: controller.signal,
    close,
    load<T>(run: (signal: AbortSignal) => Promise<T>) {
      if (controller.signal.aborted) return Promise.reject(controller.signal.reason);
      const task = Promise.resolve().then(() => {
        controller.signal.throwIfAborted();
        return run(controller.signal);
      });
      tasks.add(task);
      void task.then(
        () => tasks.delete(task),
        () => tasks.delete(task),
      );
      return task;
    },
  };
}

/** Couple an existing Web Stream, including a host's Flight stream, to request completion.
 * @param scope - Request that produced the source.
 * @param source - Renderer bytes, consumed with backpressure.
 * @returns A byte stream releasing on exhaustion, cancellation or error.
 */
export function bindRequestStream(
  scope: RequestScope,
  source: ReadableStream<Uint8Array>,
): ReadableStream<Uint8Array> {
  let reader: ReadableStreamDefaultReader<Uint8Array>;
  try {
    reader = source.getReader();
  } catch (error) {
    void scope.close(error).catch(() => {});
    throw error;
  }
  async function cancelSource(reason: unknown) {
    try {
      await reader.cancel(reason);
    } finally {
      reader.releaseLock();
    }
  }
  let ended = false;
  function release(reason?: unknown) {
    if (!ended) {
      ended = true;
      scope.signal.removeEventListener('abort', onAbort);
    }
    return scope.close(reason);
  }
  let output: ReadableStreamDefaultController<Uint8Array>;
  function onAbort() {
    if (ended) return;
    const reason = scope.signal.reason;
    output.error(reason);
    void release(reason).catch(() => {});
    void cancelSource(reason).catch(() => {});
  }
  return new ReadableStream(
    {
      start(controller) {
        output = controller;
        if (scope.signal.aborted) onAbort();
        else scope.signal.addEventListener('abort', onAbort, { once: true });
      },
      async pull(controller) {
        try {
          const result = await reader.read();
          if (ended) return;
          if (result.done) {
            reader.releaseLock();
            // Every byte is delivered: finish the response now. Waiting for cleanup first
            // would hold it open for as long as any loader ignores its abort signal.
            controller.close();
            void release().catch((error) => console.error(error));
          } else controller.enqueue(result.value);
        } catch (error) {
          if (!ended) reader.releaseLock();
          await release(error);
          controller.error(error);
        }
      },
      async cancel(reason) {
        const closed = release(reason);
        try {
          await cancelSource(reason);
        } finally {
          await closed;
        }
      },
    },
    { highWaterMark: 0 },
  );
}

/** Render a React tree with the Web Streams renderer used by the Bun host.
 * @param scope - Inactive request owner for the whole stream.
 * @param element - Prepared tree, including any Suspense boundaries.
 * @param onError - Receives renderer diagnostics including errors after the shell.
 * @returns Stream with request ownership through its final read or cancellation.
 */
export async function renderRequestStream(
  scope: RequestScope,
  element: ReactNode,
  onError?: (error: unknown) => void,
): Promise<ReadableStream<Uint8Array>> {
  try {
    scope.signal.throwIfAborted();
    const { renderToReadableStream } = await import('react-dom/server.edge');
    return bindRequestStream(
      scope,
      await renderToReadableStream(element, {
        signal: scope.signal,
        // Without a caller handler React logs late boundary errors itself.
        ...(onError && {
          onError(error: unknown) {
            onError(error);
          },
        }),
      }),
    );
  } catch (error) {
    await scope.close(error);
    throw error;
  }
}
