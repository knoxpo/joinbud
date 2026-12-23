import type { FeatureManifest, FeatureMap, FeatureValue } from './definitions.js';
import { createFeatures, type FeatureScope, type Features } from './engine.js';
import type { EvaluationContext } from './evaluator.js';

/**
 * Settings of {@link createTestFeatures}.
 * @typeParam D - Feature definitions.
 */
export interface TestOptions<D extends FeatureMap = FeatureMap> {
  /** Values forced for this test. Capabilities, prerequisites and groups still apply. */
  readonly values?: { readonly [K in keyof D]?: FeatureValue<D[K]> };
  /** Context fields to set. The environment is always `test`. */
  readonly context?: Partial<Omit<EvaluationContext, 'environment'>>;
}

/**
 * An isolated engine with one scope.
 * @typeParam D - Feature definitions.
 */
export interface TestFeatures<D extends FeatureMap = FeatureMap> {
  /** The engine. Disposing it disposes subscribed scopes. */
  readonly engine: Features<D>;
  /** Scope at time 0 unless the context sets another. */
  readonly scope: FeatureScope<D>;
}

/**
 * Create an engine for a test, with forced values and a fixed clock.
 * @typeParam D - Feature definitions.
 * @param definitions - Manifest under test.
 * @param options - Forced values and context.
 * @returns A new engine and scope that share nothing with other tests.
 */
export function createTestFeatures<D extends FeatureMap>(
  definitions: FeatureManifest<D>,
  options: TestOptions<D> = {},
): TestFeatures<D> {
  const engine = createFeatures({
    definitions,
    environment: 'test',
    overrides: options.values,
  });
  const scope = engine.scope({ nowMs: 0, ...options.context, environment: 'test' });
  return { engine, scope };
}
