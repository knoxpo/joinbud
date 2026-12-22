import type { FeatureDefinition, FeatureMap } from '@joinbud/features';
import type {
  Logger,
  EvaluationContext as OpenFeatureContext,
  Provider,
} from '@openfeature/server-sdk';
import { type ProviderOptions, resolve } from './map.ts';

export type { ProviderOptions } from './map.ts';

/**
 * Create a provider for `@openfeature/server-sdk`. Every evaluation has its own scope, so
 * concurrent requests cannot see each other's context. The provider holds nothing between
 * evaluations and never disposes the engine.
 * @typeParam D - Feature definitions.
 * @param options - Engine and context function.
 * @returns A provider for `OpenFeature.setProviderAndWait`.
 */
export function createServerProvider<D extends FeatureMap>(options: ProviderOptions<D>): Provider {
  const { engine, context } = options;
  const resolver =
    <T>(...kinds: FeatureDefinition['kind'][]) =>
    async (key: string, _fallback: unknown, of: OpenFeatureContext, logger: Logger) =>
      resolve<T>(
        engine.manifest,
        kinds,
        key,
        () => {
          const scope = engine.scope(context(of));
          try {
            return scope.lookup(key);
          } finally {
            scope.dispose();
          }
        },
        logger,
      );
  return {
    metadata: { name: 'joinbud-features' },
    runsOn: 'server',
    resolveBooleanEvaluation: resolver('boolean'),
    resolveStringEvaluation: resolver('string', 'variant'),
    resolveNumberEvaluation: resolver('number'),
    // The SDK lets the caller name the type of an object, which nothing here can check.
    resolveObjectEvaluation: resolver<never>('json'),
  };
}
