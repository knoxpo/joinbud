import { batch, recorded } from './graph.js';

/**
 * Apply synchronous writes atomically: if `change` throws, every signal, store,
 * atom and collection write it made is undone and nothing is published.
 *
 * Writes are applied as they happen, so reads inside see them, including derived values and
 * aggregates. Subscribers and effects run once after a successful commit. After a rollback
 * `subscribe` and `subscribeDelta` listeners are told nothing; an effect or watch whose inputs
 * were touched may run once more, with the restored values. Nothing ever observes a staged
 * value. Only Delta state is restored: I/O, promises and values that escaped are not.
 * A rollback restores values and collection order; revision counters and snapshot array
 * identities still advance.
 * @typeParam T - Callback result; a thenable is rejected and rolled back.
 * @param change - Synchronous reads and writes. Transactions do not nest.
 * @returns The callback result.
 * @experimental Shipped and supported, but its contract may still change in a minor release.
 *   Known limit: after a rollback an effect whose inputs were touched can run once more.
 */
export function transaction<T>(change: () => T): T {
  return batch(() => {
    const outcome = recorded(change);
    const asynchronous =
      !outcome.failed &&
      typeof (outcome.result as { then?: unknown } | undefined)?.then === 'function';
    if (!outcome.failed && !asynchronous) return outcome.result as T;
    // Still inside the batch: undoing here means subscribers see no net change.
    for (let step = outcome.log.length - 1; step >= 0; step--) (outcome.log[step] as () => void)();
    throw asynchronous ? new TypeError('transaction callbacks must be synchronous') : outcome.error;
  });
}
