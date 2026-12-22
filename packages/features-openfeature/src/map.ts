import type {
  Decision,
  DecisionReason,
  DecisionSource,
  EvaluationContext,
  FeatureDefinition,
  FeatureManifest,
  FeatureMap,
  Features,
} from '@joinbud/features';
import {
  FlagNotFoundError,
  type Logger,
  type EvaluationContext as OpenFeatureContext,
  type ResolutionDetails,
  type StandardResolutionReasons,
  TypeMismatchError,
} from '@openfeature/core';

/**
 * Settings of a provider.
 * @typeParam D - Feature definitions.
 */
export interface ProviderOptions<D extends FeatureMap = FeatureMap> {
  /** Engine that decides. The caller keeps and disposes it. */
  readonly engine: Features<D>;
  /**
   * Build the trusted context. Nothing else reaches the engine, so OpenFeature fields set the
   * environment, tenant or capabilities only if this function copies them.
   * @param of - Context merged by OpenFeature.
   * @returns Context to evaluate with. While it throws, every feature has its safe default.
   */
  readonly context: (of: OpenFeatureContext) => EvaluationContext;
}

// Both records name every member, so a new reason or source does not compile until it is placed.
const reasons: Readonly<Record<DecisionReason, keyof typeof StandardResolutionReasons>> = {
  default: 'DEFAULT',
  'incompatible-variant': 'DEFAULT',
  static: 'STATIC',
  override: 'STATIC',
  enforced: 'STATIC',
  environment: 'STATIC',
  tenant: 'STATIC',
  preference: 'TARGETING_MATCH',
  rule: 'TARGETING_MATCH',
  rollout: 'SPLIT',
  projected: 'UNKNOWN',
  'not-ready': 'DISABLED',
  expired: 'DISABLED',
  'kill-switch': 'DISABLED',
  'outside-window': 'DISABLED',
  'not-eligible': 'DISABLED',
  'not-entitled': 'DISABLED',
  'tenant-denied': 'DISABLED',
  'incompatible-client': 'DISABLED',
  prerequisite: 'DISABLED',
  conflict: 'DISABLED',
  'unknown-feature': 'ERROR',
};
const sources: { readonly [S in DecisionSource]: S } = {
  definition: 'definition',
  build: 'build',
  host: 'host',
  policy: 'policy',
  tenant: 'tenant',
  user: 'user',
  server: 'server',
};

/**
 * Resolve one flag. An `errorCode` or an exception makes the SDK return the caller's default,
 * which could turn on what a kill switch turned off. Only mistakes in the calling code, an
 * unknown key or the wrong type, are therefore reported that way.
 * @typeParam T - Value type of the resolver.
 * @param manifest - Definitions of the engine.
 * @param kinds - Kinds of feature that the resolver serves.
 * @param key - Flag key.
 * @param decide - Decides a defined feature.
 * @param logger - Receives a failure to decide.
 * @returns Details without an error code.
 * @throws `FlagNotFoundError` or `TypeMismatchError`.
 */
export function resolve<T>(
  manifest: FeatureManifest,
  kinds: readonly FeatureDefinition['kind'][],
  key: string,
  decide: () => Decision,
  logger: Logger,
): ResolutionDetails<T> {
  if (!Object.hasOwn(manifest.features, key))
    throw new FlagNotFoundError(`Feature "${key}" is not defined`);
  const { kind, safeDefault } = manifest.features[key];
  if (!kinds.includes(kind)) throw new TypeMismatchError(`Feature "${key}" is of kind ${kind}`);
  try {
    const { value, variant, status, available, reason, source, revision, ruleId } = decide();
    return {
      value: value as T,
      variant,
      reason: reasons[reason],
      flagMetadata: {
        status,
        available,
        reason,
        source: sources[source],
        revision,
        ...(ruleId === undefined ? {} : { ruleId }),
      },
    };
  } catch (error) {
    logger.error(`Feature "${key}" could not be decided and has its safe default`, error);
    return {
      value: safeDefault as T,
      reason: 'ERROR',
      flagMetadata: { status: 'error', available: false },
    };
  }
}
