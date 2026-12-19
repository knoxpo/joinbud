import { type ApiResult, apiFailure, type RequestOptions } from './contracts.ts';

export const timeoutHeader = 'x-joinbud-timeout-ms';

export async function runRequest<Value>(
  options: RequestOptions | undefined,
  run: (signal: AbortSignal) => Promise<ApiResult<Value>>,
  settleAfterAbort = false,
): Promise<ApiResult<Value>> {
  const timeout = options?.timeoutMs;
  if (
    timeout !== undefined &&
    (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 300_000)
  ) {
    return apiFailure('INVALID_INPUT');
  }

  const caller = options?.signal;
  const controller = new AbortController();
  const signal = controller.signal;
  const forwardAbort = () => controller.abort(caller?.reason);
  if (caller?.aborted) {
    forwardAbort();
  } else {
    caller?.addEventListener('abort', forwardAbort, { once: true });
  }
  const aborted = () =>
    apiFailure(
      signal.reason instanceof DOMException && signal.reason.name === 'TimeoutError'
        ? 'DEADLINE_EXCEEDED'
        : 'CANCELLED',
    );
  const timer =
    timeout === undefined
      ? undefined
      : setTimeout(
          () => controller.abort(new DOMException('Request deadline exceeded', 'TimeoutError')),
          timeout,
        );
  let onAbort = () => {};
  try {
    if (signal.aborted) return aborted();
    if (settleAfterAbort) {
      const result = await run(signal);
      return signal.aborted ? aborted() : result;
    }
    const cancellation = new Promise<ApiResult<Value>>((resolve) => {
      onAbort = () => resolve(aborted());
      signal.addEventListener('abort', onAbort, { once: true });
    });
    return await Promise.race([cancellation, run(signal)]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', onAbort);
    caller?.removeEventListener('abort', forwardAbort);
  }
}
