import type {
  Decision,
  FeatureManifest,
  FeatureMap,
  FeatureReader,
  FeatureValue,
} from '@joinbud/features';
import {
  customRef,
  getCurrentScope,
  type InjectionKey,
  inject,
  onScopeDispose,
  provide,
  type ShallowRef,
  shallowRef,
  ssrContextKey,
} from 'vue';

/**
 * Vue composables for one set of features.
 * @typeParam D - Feature definitions.
 */
export interface FeatureBindings<D extends FeatureMap> {
  /**
   * Give a reader to the components below. Call it in `setup()`. As with every value given to
   * Vue's `provide`, the component that calls it does not see the reader itself.
   * @param reader - A scope or hydrated features. The caller keeps it and disposes it.
   * @throws Error when the reader was made from a manifest with another id.
   */
  provideFeatures(reader: FeatureReader<D>): void;
  /**
   * Follow one feature. Call it in `setup()`, or in an `effectScope` that runs in an app
   * context. The subscription ends with that scope.
   * @typeParam K - Feature key.
   * @param key - Feature key.
   * @returns The current decision. It changes when the value or the availability changes.
   * @throws Error when there is no Vue scope or no reader.
   */
  useFeature<K extends keyof D & string>(
    key: K,
  ): Readonly<ShallowRef<Decision<FeatureValue<D[K]>>>>;
}

/**
 * Create composables typed by a manifest. Call it once, next to the definitions.
 * @typeParam D - Feature definitions.
 * @param manifest - Result of `defineFeatures`.
 * @returns Composables that work only with each other.
 */
export function createFeatureBindings<D extends FeatureMap>(
  manifest: FeatureManifest<D>,
): FeatureBindings<D> {
  const injectionKey: InjectionKey<FeatureReader<D>> = Symbol(`features ${manifest.id}`);
  return {
    provideFeatures(reader) {
      if (reader.manifest.id !== manifest.id)
        throw new Error(
          `provideFeatures expects features of manifest "${manifest.id}", not "${reader.manifest.id}"`,
        );
      provide(injectionKey, reader);
    },
    useFeature(key) {
      if (!getCurrentScope())
        throw new Error('useFeature needs a Vue scope: call it in setup() or effectScope().run()');
      const reader = inject(injectionKey, undefined);
      if (!reader)
        throw new Error('useFeature found no features: call provideFeatures in a parent component');
      // Vue does not dispose component scopes on the server, so a subscription would leak there.
      // Reading at render time still shows what changed while the component was fetching.
      if (inject(ssrContextKey, undefined))
        return customRef(() => ({ get: () => reader.getSnapshot(key), set() {} }));
      const decision = shallowRef(reader.getSnapshot(key));
      onScopeDispose(
        reader.subscribe(key, (next) => {
          decision.value = next;
        }),
      );
      // A change before the subscription was not reported.
      decision.value = reader.getSnapshot(key);
      return decision;
    },
  };
}
