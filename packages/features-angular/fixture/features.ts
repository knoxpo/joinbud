// The features of the fixture and of the unit tests.
import {
  configured,
  createFeatures,
  defineFeatures,
  type FeaturePolicy,
  type FeatureReader,
} from '@joinbud/features';
import { createFeatureBindings } from '../src/index.ts';

const theme = {
  kind: 'variant',
  variants: ['classic', 'modern'],
  default: 'classic',
  safeDefault: 'classic',
  visibility: 'client-resolved',
} as const;
export const manifest = defineFeatures(
  {
    'app.header': theme,
    'app.footer': theme,
    'app.export': {
      kind: 'boolean',
      default: true,
      safeDefault: false,
      visibility: 'client-resolved',
    },
  },
  { id: 'fixture' },
);
export type Reader = FeatureReader<typeof manifest.features>;
export const { provideFeatures, injectFeature } = createFeatureBindings(manifest);

/** An engine with one scope. `publish` puts policies into effect, `live` counts listeners. */
export function setup() {
  const engine = createFeatures({
    definitions: manifest,
    project: configured('shop'),
    environment: 'test',
  });
  const scope = engine.scope({ environment: 'test', nowMs: 0 });
  let revision = 0;
  let live = 0;
  const reader: Reader = {
    ...scope,
    subscribe(key, listener) {
      const stop = scope.subscribe(key, listener);
      live++;
      return () => {
        live--;
        stop();
      };
    },
  };
  return {
    scope,
    reader,
    live: () => live,
    publish(features: { [key: string]: FeaturePolicy }) {
      const result = engine.apply({
        schemaVersion: 1,
        revision: ++revision,
        project: 'shop',
        environment: 'test',
        manifestId: manifest.id,
        features,
      });
      if (!result.ok) throw new Error(JSON.stringify(result));
    },
  };
}
export const modern = { 'app.header': { assign: 'modern' }, 'app.footer': { assign: 'modern' } };
