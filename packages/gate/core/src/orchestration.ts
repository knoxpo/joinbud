import type { FeatureMap, FeatureValue } from './definitions.js';
import type { FeatureReader } from './engine.js';
import type { Decision } from './evaluator.js';
import { FeaturesError, type JsonValue, own } from './json.js';

/**
 * Loads one implementation, usually with a dynamic import.
 * @typeParam T - Implementation type.
 */
export type Loader<T> = () => T | Promise<T>;

/**
 * Implementation names a feature selects between.
 * @typeParam F - Feature definition.
 */
export type ImplementationName<F> = F extends { readonly kind: 'variant' }
  ? FeatureValue<F> & string
  : 'on' | 'off';

/** Keys of the features that can select an implementation. */
type Selectable<D> = {
  [K in keyof D]: D[K] extends { readonly kind: 'variant' | 'boolean' } ? K : never;
}[keyof D] &
  string;

/**
 * Implementations of one feature.
 * @typeParam N - Implementation names.
 * @typeParam L - Loaders by name.
 * @typeParam U - Implementation used while the feature is unavailable.
 * @typeParam F - Implementation used after a failure.
 */
export interface Implementations<N extends string, L, U = never, F = never> {
  /**
   * One loader per variant, or `on` and `off` for a Boolean feature. `undefined` marks an
   * implementation that this build leaves out; selecting it is a load failure.
   */
  readonly variants: L & { readonly [K in Exclude<keyof L, N>]: never };
  /** Used while the feature is unavailable. Without it, loading then gives undefined. */
  readonly unavailable?: Loader<U>;
  /** Used when the selected loader fails. Without it, loading then throws. */
  readonly failed?: Loader<F>;
}

/**
 * Loaders by implementation name.
 * @typeParam N - Implementation names.
 */
export type Loaders<N extends string> = { readonly [K in N]: Loader<unknown> | undefined };

/**
 * What a loader gives. Distributes over a loader that may be undefined.
 * @typeParam F - Loader.
 */
export type LoaderResult<F> = F extends () => infer R ? Awaited<R> : never;

/**
 * What the loaders of a feature give.
 * @typeParam L - Loaders by name.
 */
export type LoadedBy<L> = { [K in keyof L]: LoaderResult<L[K]> }[keyof L];

/**
 * A loaded implementation.
 * @typeParam T - Implementation type.
 */
export interface Loaded<T> {
  /** Variant name, `on` or `off`; `unavailable` when `decision.available` is false. */
  readonly name: string;
  /** Decision that selected it. */
  readonly decision: Decision;
  /** The implementation, or undefined when none is registered for an unavailable feature. */
  readonly implementation: T | undefined;
  /** Why the selected loader failed, when `failed` stands in for it. */
  readonly failure?: unknown;
}

/**
 * Lazily loaded implementations of one feature.
 * @typeParam T - Implementation type.
 */
export interface FeatureModule<T> {
  /**
   * Load the implementation selected now. Loaders of others are never called. If the selection
   * changes while it loads, the new selection is loaded instead. Rejects when the scope was
   * disposed before the implementation arrived.
   * @returns The implementation in force when the promise settles.
   */
  load(): Promise<Loaded<T>>;
  /**
   * Observe changes of the selection.
   * @param listener - Called after a change.
   * @returns Stops observing.
   */
  subscribe(listener: () => void): () => void;
  /** Current decision. */
  decision(): Decision;
}

const nameOf = (decision: Decision) =>
  !decision.available
    ? 'unavailable'
    : typeof decision.value === 'boolean'
      ? decision.value
        ? 'on'
        : 'off'
      : (decision.value as string);

/** What is selected. Differs from the name, because a variant may be called `unavailable`. */
const idOf = (decision: Decision) => (decision.available ? `=${nameOf(decision)}` : 'unavailable');

/**
 * Bind implementations to a feature. The feature is decided before any loader runs, and policy
 * can only choose among the loaders given here.
 * @typeParam D - Feature definitions.
 * @typeParam K - Feature key.
 * @typeParam L - Loaders by name.
 * @typeParam U - Implementation used while the feature is unavailable.
 * @typeParam F - Implementation used after a failure.
 * @param reader - Scope that decides the feature.
 * @param key - Boolean or variant feature.
 * @param implementations - A loader for every value.
 * @returns A module that loads on demand.
 */
export function featureModule<
  D extends FeatureMap,
  K extends Selectable<D>,
  L extends Loaders<ImplementationName<D[K]>>,
  U = never,
  F = never,
>(
  reader: FeatureReader<D>,
  key: K,
  implementations: Implementations<ImplementationName<D[K]>, L, U, F>,
): FeatureModule<LoadedBy<L> | U | F> {
  type T = LoadedBy<L> | U | F;
  const decision = () => reader.getSnapshot(key) as Decision;
  const variants = implementations.variants as { readonly [name: string]: Loader<T> | undefined };
  const pending = new Map<string, Promise<T>>();
  /** Load once per implementation. A failure is forgotten, so that a later attempt can succeed. */
  const once = (name: string, loader: Loader<T>) => {
    let promise = pending.get(name);
    if (!promise) {
      promise = (async () => loader())();
      pending.set(name, promise);
      promise.catch(() => pending.delete(name));
    }
    return promise;
  };
  const attempt = async (selected: Decision): Promise<Loaded<T>> => {
    const name = nameOf(selected);
    const { unavailable, failed } = implementations;
    if (!selected.available)
      return {
        name,
        decision: selected,
        implementation: unavailable && (await once('unavailable', unavailable)),
      };
    try {
      const loader = own(variants, name);
      if (!loader)
        throw new FeaturesError('load-failed', `"${key}" has no "${name}" in this build`);
      return { name, decision: selected, implementation: await once(idOf(selected), loader) };
    } catch (failure) {
      if (!failed || idOf(decision()) !== idOf(selected)) throw failure;
      return { name, decision: selected, implementation: await once('failed', failed), failure };
    }
  };
  return Object.freeze({
    decision,
    subscribe: (listener: () => void) => reader.subscribe(key, () => listener()),
    async load() {
      for (;;) {
        const selected = decision();
        const passed = () => idOf(decision()) !== idOf(selected);
        let stop = () => {};
        // Stops waiting when the selection changes, because the loader may hang.
        const change = new Promise<undefined>((resolve) => {
          stop = reader.subscribe(key, () => {
            if (passed()) resolve(undefined);
          });
        });
        try {
          const result = await Promise.race([attempt(selected), change]);
          // Throws once the scope is disposed: nothing would announce a later denial.
          reader.evaluate(key);
          if (result && !passed()) return result;
        } catch (failure) {
          if (!passed()) throw failure;
        } finally {
          stop();
        }
      }
    },
  });
}

/**
 * Steps of replacing one implementation by another. Every step may be asynchronous. A step must
 * not wait for {@link Activation.apply}, which waits for the step.
 * @typeParam T - Implementation type.
 * @typeParam I - Prepared instance.
 */
export interface Lifecycle<T, I> {
  /**
   * Create an instance without making it visible. Must not have effects that `dispose` cannot
   * undo, because the instance is discarded if the selection changes meanwhile.
   * @param loaded - Implementation and the decision that selected it.
   */
  prepare(loaded: Loaded<T>): I | Promise<I>;
  /**
   * Make an instance current.
   * @param instance - What `prepare` returned.
   */
  activate?(instance: I): void | Promise<void>;
  /**
   * Stop an instance from being current.
   * @param instance - What `prepare` returned.
   */
  deactivate?(instance: I): void | Promise<void>;
  /**
   * Release an instance. Called exactly once for each prepared instance.
   * @param instance - What `prepare` returned.
   */
  dispose?(instance: I): void | Promise<void>;
}

/** Settings of {@link activateFeature}. */
export interface ActivationOptions {
  /**
   * `immediate` follows every change. `manual` changes only when `apply` is called, for example
   * at the next navigation, request or reload. A feature that becomes unavailable is always
   * deactivated at once.
   */
  readonly switch?: 'immediate' | 'manual';
  /** Receives failures of loaders and lifecycle steps that no `apply` call reports. */
  readonly onError: (error: unknown) => void;
}

/**
 * Keeps at most one implementation of a feature active.
 * @typeParam I - Prepared instance.
 */
export interface Activation<I> {
  /** Active instance, if any. */
  readonly current: I | undefined;
  /**
   * Bring the active instance in line with the current decision.
   * @returns Settles when nothing is left to do. Rejects when a step failed.
   */
  apply(): Promise<void>;
  /**
   * Deactivate and release the instance, and stop following the feature. An instance that is
   * still being prepared or activated is released when that step ends.
   */
  dispose(): Promise<void>;
}

/**
 * Keep the selected implementation of a feature active.
 *
 * A replacement is prepared first, then the old instance is deactivated and disposed, and the new
 * one activated. If preparing fails, an old instance that is still permitted stays.
 * If activating fails, no instance is active. An instance of a feature that became unavailable
 * is deactivated before anything else is loaded.
 * @typeParam T - Implementation type.
 * @typeParam I - Prepared instance.
 * @param module - Implementations.
 * @param lifecycle - What to do with them.
 * @param options - When to switch, and where failures go.
 * @returns A handle, to be disposed before the scope. Nothing is loaded until `apply` is called, or the first change.
 */
export function activateFeature<T, I>(
  module: FeatureModule<T>,
  lifecycle: Lifecycle<T, I>,
  options: ActivationOptions,
): Activation<I> {
  let active: { readonly id: string; readonly instance: I } | undefined;
  let closed = false;
  let queue: Promise<void> = Promise.resolve();
  let retiring: Promise<void> = Promise.resolve();
  const selected = () => (closed ? undefined : idOf(module.decision()));

  /** Release the active instance now. Does not wait for the queue, where a load may hang. */
  const retire = (): Promise<void> => {
    const old = active;
    if (!old) return retiring;
    active = undefined;
    const done = (async () => {
      try {
        await lifecycle.deactivate?.(old.instance);
      } finally {
        await lifecycle.dispose?.(old.instance);
      }
    })();
    retiring = done.catch(() => {});
    return done;
  };
  const denied = () => !module.decision().available && active?.id !== 'unavailable';
  const reconcile = async () => {
    for (;;) {
      // Also covers a denial that arrived while the instance was being activated.
      if (closed || denied()) await retire();
      if (selected() === active?.id) return;
      const loaded = await module.load();
      const id = idOf(loaded.decision);
      if (selected() !== id) continue;
      if (!loaded.decision.available && loaded.implementation === undefined) {
        await retire();
        if (selected() === id) return;
        continue;
      }
      const instance = await lifecycle.prepare(loaded);
      let current = false;
      try {
        if (selected() === id) await retire();
        // Releasing the old instance took time, so look again.
        if (selected() === id) {
          await lifecycle.activate?.(instance);
          active = { id, instance };
          current = true;
        }
      } finally {
        if (!current) await lifecycle.dispose?.(instance);
      }
    }
  };
  const stop = module.subscribe(() => {
    if (denied()) retire().catch(options.onError);
    if (options.switch !== 'manual') apply().catch(options.onError);
  });
  /** One switch at a time, so that steps of two switches never interleave. */
  const apply = () => {
    const turn = queue.then(reconcile);
    queue = turn.catch(() => {});
    return turn;
  };
  return Object.freeze({
    get current() {
      return active?.instance;
    },
    apply,
    dispose() {
      closed = true;
      stop();
      return retire();
    },
  });
}

/** One use of a feature, without anything that identifies the user. */
export interface Exposure {
  /** Feature key. */
  readonly key: string;
  /** Value in effect. */
  readonly value: JsonValue;
  /** Why it is in effect. */
  readonly reason: Decision['reason'];
  /** Rule that assigned it. */
  readonly ruleId?: string;
  /** Configuration revision. */
  readonly revision: number;
}

/**
 * Report which features were really used. Nothing is sent by itself: call the result where a
 * feature takes effect, and forward the report only with the user's consent where required.
 * @typeParam D - Feature definitions.
 * @param reader - Scope that decides features.
 * @param report - Receives each different value, reason and rule of a feature once.
 * @returns A function that records one use. It never throws because of `report`.
 */
export function trackExposure<D extends FeatureMap>(
  reader: FeatureReader<D>,
  report: (exposure: Exposure) => void,
): (key: keyof D & string) => void {
  const seen = new Set<string>();
  return (key) => {
    // Not the snapshot, whose rule and revision may lag.
    const { available, value, reason, ruleId, revision } = reader.evaluate(key) as Decision;
    const id = JSON.stringify([key, value, reason, ruleId]);
    if (!available || seen.has(id)) return;
    seen.add(id);
    try {
      report({ key, value, reason, revision, ...(ruleId === undefined ? {} : { ruleId }) });
    } catch (error) {
      void Promise.reject(error);
    }
  };
}
