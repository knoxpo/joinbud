import type { Decision, FeatureDefinition, FeatureMap, FeatureScope } from '@joinbud/features';
import {
  type Logger,
  type EvaluationContext as OpenFeatureContext,
  OpenFeatureEventEmitter,
  type Provider,
  ProviderEvents,
} from '@openfeature/web-sdk';
import { type ProviderOptions, resolve } from './map.ts';

export type { ProviderOptions } from './map.ts';

/**
 * Create a provider for `@openfeature/web-sdk`. It holds one scope that follows the OpenFeature
 * context, and emits `PROVIDER_CONFIGURATION_CHANGED` with the keys whose value or availability
 * changed. Closing it releases the scope, never the engine.
 * @typeParam D - Feature definitions.
 * @param options - Engine and context function.
 * @returns A provider for `OpenFeature.setProviderAndWait`, for one domain.
 */
export function createWebProvider<D extends FeatureMap>(options: ProviderOptions<D>): Provider {
  const { engine, context } = options;
  const events = new OpenFeatureEventEmitter();
  const keys = Object.keys(engine.manifest.features) as (keyof D & string)[];
  let open = false;
  let scope: FeatureScope<D> | undefined;
  let seen: (Decision | undefined)[] = [];
  const snapshots = () => keys.map((key) => scope?.getSnapshot(key) as Decision | undefined);

  // One change may affect several features. The first notification reports all of them.
  const notify = () => {
    const before = seen;
    seen = snapshots();
    const flagsChanged = keys.filter((_, i) => seen[i] !== before[i]);
    if (flagsChanged.length) events.emit(ProviderEvents.ConfigurationChanged, { flagsChanged });
  };
  const close = () => {
    scope?.dispose();
    scope = undefined;
  };
  const follow = (of: OpenFeatureContext) => {
    try {
      const next = context(of);
      if (scope) scope.updateContext(next);
      else {
        scope = engine.scope(next);
        for (const key of keys) scope.subscribe(key, notify);
      }
    } catch (error) {
      // The previous context may belong to another user, so it must not stay in effect.
      close();
      throw error;
    }
  };
  const resolver =
    <T>(...kinds: FeatureDefinition['kind'][]) =>
    (key: string, _fallback: unknown, _of: OpenFeatureContext, logger: Logger) =>
      resolve<T>(
        engine.manifest,
        kinds,
        key,
        () => {
          if (!scope) throw new Error('The provider has no valid context');
          return scope.lookup(key);
        },
        logger,
      );

  return {
    metadata: { name: 'joinbud-features' },
    runsOn: 'client',
    // The SDK then refuses a second domain, whose context would replace that of the first.
    domainScoped: true,
    events,
    async initialize(of = {}) {
      open = true;
      follow(of);
      seen = snapshots();
    },
    onContextChange(_old, of) {
      // The SDK still calls this after `OpenFeature.close()`.
      if (!open) return;
      const recovering = !scope;
      try {
        follow(of);
      } catch (error) {
        // The SDK counts pending changes wrongly after a synchronous exception.
        return Promise.reject(error);
      } finally {
        notify();
      }
      // The SDK records a rejection later, which must not replace this success.
      if (recovering) return Promise.resolve();
    },
    async onClose() {
      open = false;
      close();
      // The SDK adds its handlers again when the provider is set again.
      events.removeAllHandlers();
    },
    resolveBooleanEvaluation: resolver('boolean'),
    resolveStringEvaluation: resolver('string', 'variant'),
    resolveNumberEvaluation: resolver('number'),
    // The SDK lets the caller name the type of an object, which nothing here can check.
    resolveObjectEvaluation: resolver<never>('json'),
  };
}
