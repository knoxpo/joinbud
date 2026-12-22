import { batch, computed, type ReadonlySignal, signal, type WritableSignal } from '@joinbud/delta';
import type { Decision, FeatureMap, FeatureReader, FeatureValue } from '@joinbud/features';

interface Bridge {
  /** Raised by every notification of the reader. One signal for all features of a reader. */
  readonly version: WritableSignal<number>;
  readonly signals: Map<string, ReadonlySignal<unknown>>;
}

const bridges = new WeakMap<object, Bridge>();

/**
 * Follow the decision of one feature. Features that change together change together here too, so
 * a computed over several of them never sees half of a change.
 *
 * The first call for a key subscribes to the reader, and only disposing the reader ends that.
 * @typeParam D - Feature definitions.
 * @typeParam K - Feature key.
 * @param reader - Scope or hydrated features. The caller disposes it.
 * @param key - Feature key.
 * @returns The signal of this reader and key, the same one on every call. It publishes when value
 * or availability changes, and keeps its last decision after the reader is disposed.
 * @throws FeaturesError for an undefined feature, or a new key of a disposed reader.
 */
export function featureSignal<D extends FeatureMap, K extends keyof D & string>(
  reader: FeatureReader<D>,
  key: K,
): ReadonlySignal<Decision<FeatureValue<D[K]>>> {
  let bridge = bridges.get(reader);
  if (!bridge) {
    bridge = { version: signal(0), signals: new Map() };
    bridges.set(reader, bridge);
  }
  const { version, signals } = bridge;
  let decision = signals.get(key) as ReadonlySignal<Decision<FeatureValue<D[K]>>> | undefined;
  if (!decision) {
    // Subscribed even while nothing observes the signal. Delta does not tell when observers come
    // and go, and an unobserved computed is only recomputed after a signal was written.
    reader.subscribe(key, () =>
      batch(() => {
        version.update((n) => n + 1);
        for (const each of signals.values()) each.peek();
      }),
    );
    decision = computed(() => {
      version();
      return reader.getSnapshot(key);
    });
    // Read now, and above before any subscriber runs. A signal read for the first time after
    // disposal, or while a change is delivered, would otherwise show a newer decision than others.
    decision.peek();
    signals.set(key, decision);
  }
  return decision;
}
