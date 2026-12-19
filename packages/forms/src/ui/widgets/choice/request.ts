import { useCallback, useEffect, useState } from 'react';

type Load<T> = (signal: AbortSignal) => T | Promise<T>;

type Result<T> = { status: 'ready'; data: T } | { status: 'error' };

/** Starts a request only after commit and associates each result with the inputs that produced it. */
export function useWidgetRequest<T>(load: Load<T> | undefined) {
  const [attempt, setAttempt] = useState(0);
  const [last, setLast] = useState<{ load: Load<T>; attempt: number; result: Result<T> }>();
  const retry = useCallback(() => setAttempt((attempt) => attempt + 1), []);

  useEffect(() => {
    if (!load) return;
    const request = new AbortController();
    const { signal } = request;
    void Promise.resolve()
      .then(() => {
        signal.throwIfAborted();
        return load(signal);
      })
      .then(
        (data) => {
          if (!signal.aborted) setLast({ load, attempt, result: { status: 'ready', data } });
        },
        () => {
          if (!signal.aborted) setLast({ load, attempt, result: { status: 'error' } });
        },
      );
    return () => request.abort();
  }, [load, attempt]);

  if (!load) return { status: 'idle' as const, retry };
  if (last?.load !== load || last.attempt !== attempt) return { status: 'loading' as const, retry };
  return { ...last.result, retry };
}
