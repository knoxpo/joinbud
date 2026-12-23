import {
  configured,
  createFeatures,
  type EvaluationContext,
  type JsonValue,
} from '../../../packages/gate/core/src/index';
import { featureModule } from '../../../packages/gate/core/src/orchestration';
import { manifest } from './manifest';
import './register';

declare const __FEATURE__: {
  readonly app: { readonly home: 'classic' | 'modern'; readonly new: boolean };
};

const context: EvaluationContext = {
  environment: 'production',
  nowMs: 1,
  subjectId: 'u-1',
  tenantId: 't-1',
};

/** Decide and load every feature with the given policy. */
export async function run(
  config?: unknown,
  tenant?: unknown,
  preferences?: { readonly [key: string]: JsonValue },
) {
  const features = createFeatures({
    definitions: manifest,
    project: configured('shop'),
    environment: 'production',
    // The engine gets its values from the same constants, so the two cannot differ.
    static: { 'app.home': __FEATURE__.app.home, 'app.new': __FEATURE__.app.new },
  });
  if (config && !features.apply(config).ok) throw new Error('project configuration refused');
  if (tenant && !features.apply(tenant, 't-1').ok) throw new Error('tenant configuration refused');
  const scope = features.scope(context, { preferences });
  const loaded = [
    await featureModule(scope, 'app.home', {
      variants: {
        classic: () => import('./classic'),
        modern: __FEATURE__.app.home === 'classic' ? undefined : () => import('./modern'),
      },
      unavailable: () => import('./classic'),
    }).load(),
    await featureModule(scope, 'app.new', {
      variants: {
        on: __FEATURE__.app.new ? () => import('./exporter') : undefined,
        off: undefined,
      },
      failed: () => ({ default: 'off' }),
    }).load(),
    await featureModule(scope, 'app.search', {
      variants: { basic: () => import('./search-basic'), full: () => import('./search-full') },
    }).load(),
  ];
  return loaded.map(({ name, decision, implementation }) => ({
    name,
    reason: decision.reason,
    implementation: implementation?.default,
  }));
}
