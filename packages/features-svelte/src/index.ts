import type { Decision, FeatureMap, FeatureReader, FeatureValue } from '@joinbud/features';

/**
 * A readable store by Svelte's store contract, so `$store` works in components.
 * @typeParam T - Value the store holds.
 */
export interface FeatureStore<T> {
  /**
   * Observe the value.
   * @param run - Called at once with the current value, then on every change.
   * @returns Stops observing.
   */
  subscribe(run: (value: T) => void): () => void;
}

/**
 * Expose one feature's decision as a Svelte store. It changes when the value or the
 * availability changes, and holds no subscription while nobody observes it.
 * @typeParam D - Feature definitions.
 * @typeParam K - Feature key.
 * @param reader - A scope or hydrated features. The caller keeps and disposes it.
 * @param key - Feature key.
 * @returns A readable store of the decision.
 */
export function featureStore<D extends FeatureMap, K extends keyof D & string>(
  reader: FeatureReader<D>,
  key: K,
): FeatureStore<Decision<FeatureValue<D[K]>>> {
  return {
    subscribe(run) {
      // Subscribed first, so that a change made inside the first call is not missed.
      const stop = reader.subscribe(key, run);
      run(reader.getSnapshot(key));
      return stop;
    },
  };
}
