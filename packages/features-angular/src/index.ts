import {
  DestroyRef,
  InjectionToken,
  type Injector,
  inject,
  type Provider,
  runInInjectionContext,
  type Signal,
  signal,
} from '@angular/core';
import type {
  Decision,
  FeatureManifest,
  FeatureMap,
  FeatureReader,
  FeatureValue,
} from '@joinbud/features';

/**
 * Angular providers and signals for one set of features.
 * @typeParam D - Feature definitions.
 */
export interface FeatureBindings<D extends FeatureMap> {
  /**
   * Provide a reader to an application, a route or a component.
   * @param factory - Returns a scope or hydrated features. It runs once per injector, in its
   * injection context, when a feature is first injected. The application keeps the reader and
   * disposes it.
   * @returns A provider. Injecting fails when the reader was made from a manifest with another id.
   */
  provideFeatures(factory: () => FeatureReader<D>): Provider;
  /**
   * Follow one feature. The subscription ends with the injection context.
   * @typeParam K - Feature key.
   * @param key - Feature key.
   * @param options - `injector` to use outside an injection context.
   * @returns The current decision. It changes when the value or the availability changes.
   */
  injectFeature<K extends keyof D & string>(
    key: K,
    options?: { injector?: Injector },
  ): Signal<Decision<FeatureValue<D[K]>>>;
}

/**
 * Create a provider and an inject function typed by a manifest. Call it once, next to the
 * definitions.
 * @typeParam D - Feature definitions.
 * @param manifest - Result of `defineFeatures`.
 * @returns Functions that work only with each other.
 */
export function createFeatureBindings<D extends FeatureMap>(
  manifest: FeatureManifest<D>,
): FeatureBindings<D> {
  const token = new InjectionToken<FeatureReader<D>>(`features ${manifest.id}`);
  const follow = <K extends keyof D & string>(key: K): Signal<Decision<FeatureValue<D[K]>>> => {
    const reader = inject(token);
    const decision = signal(reader.getSnapshot(key));
    let stop = () => {};
    // Angular refuses this in a destroyed context, so it comes before the subscription.
    inject(DestroyRef).onDestroy(() => stop());
    stop = reader.subscribe(key, (next) => decision.set(next));
    // A change before the subscription was not reported.
    decision.set(reader.getSnapshot(key));
    return decision.asReadonly();
  };
  return {
    provideFeatures: (factory) => ({
      provide: token,
      useFactory: () => {
        const reader = factory();
        if (reader.manifest.id !== manifest.id)
          throw new Error(
            `provideFeatures expects features of manifest "${manifest.id}", not "${reader.manifest.id}"`,
          );
        return reader;
      },
    }),
    injectFeature: (key, options) =>
      options?.injector ? runInInjectionContext(options.injector, () => follow(key)) : follow(key),
  };
}
