import type {
  Decision,
  FeatureManifest,
  FeatureMap,
  FeatureReader,
  FeatureValue,
} from '@joinbud/features';
import {
  createContext,
  createElement,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react';

/**
 * Properties of {@link FeatureBindings.FeaturesProvider}.
 * @typeParam D - Feature definitions.
 */
export interface FeaturesProviderProps<D extends FeatureMap> {
  /** Scope or hydrated features. The caller creates and disposes it. */
  readonly features: FeatureReader<D>;
  /** Components that read the features. */
  readonly children?: ReactNode;
}

/**
 * Provider and hook for one set of definitions.
 * @typeParam D - Feature definitions.
 */
export interface FeatureBindings<D extends FeatureMap> {
  /**
   * Supplies a reader to the components below it. Pass another reader to switch.
   * @param props - Reader and children.
   * @returns The children.
   * @throws Error when the reader was made from a manifest with another id.
   */
  FeaturesProvider(props: FeaturesProviderProps<D>): ReactNode;
  /**
   * Read a decision. The component renders again when its value or availability changes.
   * @typeParam K - Feature key.
   * @param key - Feature key.
   * @returns The decision. Check `available` before activating anything.
   * @throws Error outside a provider.
   */
  useFeature<K extends keyof D & string>(key: K): Decision<FeatureValue<D[K]>>;
}

/**
 * Create a provider and a hook typed from feature definitions. Call it once, at module level.
 * @typeParam D - Feature definitions.
 * @param manifest - Definitions from `defineFeatures`.
 * @returns The provider and the hook that belongs to it.
 */
export function createFeatureBindings<D extends FeatureMap>(
  manifest: FeatureManifest<D>,
): FeatureBindings<D> {
  interface Supplied {
    readonly features: FeatureReader<D>;
    /** Decisions at the first render of the provider. */
    readonly initial: ReadonlyMap<string, Decision>;
  }
  const Context = createContext<Supplied | undefined>(undefined);
  return {
    FeaturesProvider({ features, children }) {
      if (features.manifest.id !== manifest.id)
        throw new Error(
          `FeaturesProvider expects features of manifest "${manifest.id}", not "${features.manifest.id}"`,
        );
      // Parts of a page render or hydrate later than others, but must all match one server
      // decision. React does not repair attributes that differ, so a denial could go unseen.
      const [initial] = useState(
        () =>
          new Map(Object.keys(manifest.features).map((key) => [key, features.getSnapshot(key)])),
      );
      const value = useMemo(() => ({ features, initial }), [features, initial]);
      return createElement(Context, { value }, children);
    },
    useFeature(key) {
      const supplied = useContext(Context);
      if (!supplied) throw new Error(`useFeature("${key}") needs a FeaturesProvider above it`);
      const { features, initial } = supplied;
      // React subscribes again whenever this function changes.
      const subscribe = useCallback(
        (notify: () => void) => features.subscribe(key, notify),
        [features, key],
      );
      const snapshot = () => features.getSnapshot(key);
      return useSyncExternalStore(
        subscribe,
        snapshot,
        // An unknown key is not in the map, and getSnapshot explains that.
        () => (initial.get(key) as ReturnType<typeof snapshot> | undefined) ?? snapshot(),
      );
    },
  };
}
