import { inject, type Service, type Token, token } from '@joinbud/di';
import type { FeatureReader } from '@joinbud/features';

// A reader of particular definitions is not assignable to one of unknown definitions.
// biome-ignore lint/suspicious/noExplicitAny: one token accepts the reader of any definitions.
type AnyReader = FeatureReader<any>;

/** The scope or hydrated features that decide for an injector. Whoever created it disposes it. */
export const FEATURES: Token<AnyReader> = token<AnyReader>('FEATURES');

/**
 * Implementations a feature selects between.
 * @typeParam T - Type every implementation has.
 */
export interface FeatureImplementations<T> {
  /** Key of a Boolean or variant feature. */
  readonly feature: string;
  /** Services by variant name, or `on` and `off` for a Boolean feature. */
  readonly implementations: Readonly<Record<string, Service<T>>>;
  /** Used while the feature is unavailable, and for a value that has no implementation. */
  readonly fallback: Service<T>;
}

/**
 * Let a feature choose the implementation behind a token. The choice is made when the injector
 * that has this provider first creates the value, and holds for the life of that injector. Only
 * the factory of the chosen service runs, and its cleanup belongs to that injector.
 *
 * {@link FEATURES} must be provided by the same injector or an ancestor. Creating the value
 * throws when the feature is not defined.
 * @typeParam T - Type the token stands for.
 * @param provide - Token to provide.
 * @param options - The feature and its implementations.
 * @returns A provider for `createInjector`, `createChild` or a route.
 */
export function provideFeature<T>(
  provide: Token<T>,
  options: FeatureImplementations<NoInfer<T>>,
): {
  /** The token. */
  readonly provide: Token<T>;
  /** Creates the chosen implementation. */
  readonly useFactory: () => T;
} {
  const { feature, implementations, fallback } = options;
  return {
    provide,
    useFactory() {
      const { available, value } = inject(FEATURES).evaluate(feature);
      const name = typeof value === 'boolean' ? (value ? 'on' : 'off') : String(value);
      const chosen =
        available && Object.hasOwn(implementations, name) ? implementations[name] : fallback;
      // Not resolved as a dependency: it then needs no provider of its own.
      return chosen.factory();
    },
  };
}
