import {
  checkConfig,
  type FeatureConfig,
  type RuleAssignment,
  type TenantConfig,
} from './config.js';
import {
  accepts,
  compile,
  type FeatureManifest,
  type FeatureMap,
  type FeatureValue,
  type KeysOfKind,
} from './definitions.js';
import {
  Check,
  copyJson,
  FeaturesError,
  isObject,
  type JsonObject,
  type JsonValue,
  own,
} from './json.js';

/**
 * Values fixed by a build. Only Boolean and variant features select between implementations, so
 * only they can be fixed here.
 * @typeParam D - Feature definitions.
 */
export type StaticValues<D extends FeatureMap = FeatureMap> = {
  readonly [K in KeysOfKind<D, 'boolean' | 'variant'>]?: FeatureValue<D[K]>;
};

/** Files of a finished Vite build by name, as far as the check reads them. */
export interface StaticBundle {
  /** One emitted file. */
  readonly [file: string]:
    | {
        /** Discriminator. */
        readonly type: 'chunk';
        /** Generated JavaScript. */
        readonly code: string;
      }
    | {
        /** Discriminator. */
        readonly type: 'asset';
        /** File content. */
        readonly source: string | Uint8Array;
      };
}

/** The plugin {@link staticFeatures} returns, typed structurally so this package needs no `vite`. */
export interface StaticFeaturesPlugin {
  /** Name shown in Vite's logs. */
  readonly name: 'joinbud-static-features';
  /**
   * Adds the constants.
   * @returns Configuration merged into the project's.
   */
  config(): { define: Record<string, string> };
  /** Checks the emitted files after other plugins have added theirs. */
  readonly generateBundle: {
    /** Runs after the hooks of other plugins. */
    readonly order: 'post';
    /**
     * Fails the build when a constant was not replaced.
     * @param options - Output options, not used.
     * @param bundle - Emitted files.
     */
    handler(options: unknown, bundle: StaticBundle): void;
  };
}

/** Policy that assigns a value this build cannot give. */
export interface StaticConflict {
  /** Feature key. */
  readonly feature: string;
  /** Location in the configuration, such as `features.app.home.assign`. */
  readonly path: string;
  /** Value the policy assigns. */
  readonly value: JsonValue;
  /** Value fixed by the build. */
  readonly fixed: JsonValue;
}

function checkValues(manifest: FeatureManifest, values: unknown): JsonObject {
  const { definitions, index, keys } = compile(manifest);
  const check = new Check();
  const data = copyJson(values, '', check);
  if (!isObject(data)) check.report('', 'type');
  check.raise('invalid-options', 'Invalid static values');
  for (const key of Object.keys(data as JsonObject)) {
    const definition = definitions[index.get(key) ?? -1];
    if (!definition)
      throw new FeaturesError('unknown-feature', `Static feature "${key}" is not defined`);
    if (definition.kind !== 'boolean' && definition.kind !== 'variant')
      throw new FeaturesError(
        'wrong-kind',
        `Feature "${key}" is of kind ${definition.kind}. Only boolean and variant features can be static`,
      );
    if (!accepts(definition, (data as JsonObject)[key]))
      throw new FeaturesError('invalid-options', `Invalid static value for "${key}"`);
    // `__FEATURE__.app.home` would become `"value".home`, which is undefined and not an error.
    const nested = keys.find((other) => other.startsWith(`${key}.`));
    if (nested)
      throw new FeaturesError(
        'invalid-options',
        `Feature "${key}" cannot be static, because the key "${nested}" continues it`,
      );
  }
  return data as JsonObject;
}

/**
 * Constants for a bundler's `define` option, such as `'__FEATURE__.app.home': '"classic"'`.
 * @typeParam D - Feature definitions.
 * @param manifest - Result of `defineFeatures`.
 * @param values - Values this build fixes.
 * @returns Source text by expression.
 * @throws {@link FeaturesError} for an undefined feature, a value it does not accept, a kind other
 * than Boolean and variant, or a key that is the beginning of another key.
 */
export function staticDefines<D extends FeatureMap>(
  manifest: FeatureManifest<D>,
  values: StaticValues<D>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(checkValues(manifest, values)).map(([key, value]) => [
      `__FEATURE__.${key}`,
      JSON.stringify(value),
    ]),
  );
}

/**
 * Check that no `__FEATURE__` is left in generated JavaScript. A comment or a text that contains
 * the name counts too.
 * @param file - Name of the file, for the message.
 * @param code - Generated JavaScript, not a source map.
 * @throws {@link FeaturesError} naming the file and the expression.
 */
export function checkStaticOutput(file: string, code: string): void {
  const [left] = code.match(/\b__FEATURE__\b(\??\.[\w$]+)*/) ?? [];
  if (left)
    throw new FeaturesError(
      'unknown-feature',
      `"${left}" is left in ${file}. Write __FEATURE__.<key> in full, with the key of a feature this build fixes`,
    );
}

/**
 * Vite plugin that fixes features at build time: `plugins: [staticFeatures(manifest, values)]`.
 * The build fails when a use of `__FEATURE__` could not be replaced.
 * @typeParam D - Feature definitions.
 * @param manifest - Result of `defineFeatures`.
 * @param values - Values this build fixes. The engine must get the same ones.
 * @returns The plugin.
 * @throws {@link FeaturesError} for the same reasons as {@link staticDefines}.
 */
export function staticFeatures<D extends FeatureMap>(
  manifest: FeatureManifest<D>,
  values: StaticValues<D>,
): StaticFeaturesPlugin {
  const define = staticDefines(manifest, values);
  return {
    name: 'joinbud-static-features',
    config: () => ({ define }),
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        for (const [file, output] of Object.entries(bundle)) {
          if (output.type === 'chunk') checkStaticOutput(file, output.code);
          // Vite emits the code of a worker as an asset.
          else if (/\.[cm]?js$/.test(file)) {
            const { source } = output;
            // The name is ASCII, so bytes need no real decoding.
            const code =
              typeof source === 'string'
                ? source
                : Array.from(source, (byte) => String.fromCharCode(byte)).join('');
            checkStaticOutput(file, code);
          }
        }
      },
    },
  };
}

/**
 * Find policy that assigns values this build excluded. Such policy has no effect on an engine
 * with the same `static` values, because they outrank it. Kill switches, windows, eligibility and
 * tenant denials still work and are not reported.
 * @typeParam D - Feature definitions.
 * @param manifest - Result of `defineFeatures`.
 * @param values - Values the build fixes.
 * @param config - Configuration of a project or of a tenant.
 * @returns Every assignment of another value, also in rules that select nobody now.
 * @throws {@link FeaturesError} when the values or the configuration are invalid.
 */
export function staticConflicts<D extends FeatureMap>(
  manifest: FeatureManifest<D>,
  values: StaticValues<D>,
  config: FeatureConfig | TenantConfig,
): readonly StaticConflict[] {
  const statics = checkValues(manifest, values);
  const checked = checkConfig(config, compile(manifest));
  if (!checked.ok)
    throw new FeaturesError('invalid-config', 'Invalid configuration', checked.issues);
  return Object.entries(statics).flatMap(([feature, fixed]) => {
    const policy = own<{
      readonly enforce?: JsonValue;
      readonly assign?: JsonValue;
      readonly ruleAssignments?: readonly RuleAssignment[];
    }>(checked.value.features, feature);
    if (!policy) return [];
    const { enforce, assign, ruleAssignments = [] } = policy;
    const assigned: [string, JsonValue | undefined][] = [
      ['enforce', enforce],
      ['assign', assign],
      ...ruleAssignments.flatMap(({ value, rollout }, i): [string, JsonValue | undefined][] => [
        [`ruleAssignments.${i}.value`, value],
        [`ruleAssignments.${i}.rollout.value`, rollout?.value],
        ...(rollout?.allocations ?? []).map((allocation, n): [string, JsonValue] => [
          `ruleAssignments.${i}.rollout.allocations.${n}.value`,
          allocation.value,
        ]),
      ]),
    ];
    return assigned.flatMap(([at, value]) =>
      value === undefined || value === fixed
        ? []
        : [{ feature, path: `features.${feature}.${at}`, value, fixed }],
    );
  });
}
