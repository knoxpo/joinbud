/**
 * Queue that runs jobs in order. Jobs added while it runs wait for the current ones, and a job
 * that throws is reported without affecting the others.
 */
export function createDelivery(onError?: (error: unknown) => void) {
  const surface = (error: unknown) => {
    void Promise.reject(error);
  };
  const queue: (() => void)[] = [];
  let delivering = false;
  return (jobs: readonly (() => void)[]) => {
    for (const job of jobs) queue.push(job);
    if (delivering) return;
    delivering = true;
    try {
      for (let job = queue.shift(); job; job = queue.shift()) {
        try {
          job();
        } catch (error) {
          try {
            (onError ?? surface)(error);
          } catch (failure) {
            surface(failure);
          }
        }
      }
    } finally {
      delivering = false;
    }
  };
}
