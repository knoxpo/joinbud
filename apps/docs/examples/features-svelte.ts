/** Follow a feature decision through a readable store, by the contract that Svelte components use. */
import assert from 'node:assert/strict';
import { configured, createFeatures, defineFeatures } from '@joinbud/features';
import { featureStore } from '@joinbud/features-svelte';

// #region scope
const definitions = defineFeatures(
  {
    'shop.express': { kind: 'boolean', default: true, safeDefault: false },
    'shop.home': {
      kind: 'variant',
      variants: ['classic', 'modern'],
      default: 'classic',
      safeDefault: 'classic',
    },
  },
  { id: 'shop-1' },
);
const engine = createFeatures({
  definitions,
  project: configured('shop'),
  environment: 'production',
});
const scope = engine.scope({ environment: 'production', nowMs: Date.now(), subjectId: 'u-1' });
// #endregion

// #region store
const home = featureStore(scope, 'shop.home');

// What `$home` does in a component: called at once, then on every change.
const shown: string[] = [];
const stop = home.subscribe(({ available, value }) => {
  shown.push(available ? value : `${value} (unavailable)`);
});
// #endregion

const publish = (revision: number, features: object) =>
  assert.equal(
    engine.apply({
      schemaVersion: 1,
      project: 'shop',
      environment: 'production',
      manifestId: definitions.id,
      revision,
      features,
    }).ok,
    true,
  );
publish(1, { 'shop.home': { assign: 'modern' } });
publish(2, { 'shop.home': { killSwitch: true } });

// #region end
stop(); // Svelte does this when the component unmounts
scope.dispose(); // you do this when the user or the request is gone
// #endregion

publish(3, {});
assert.deepEqual(shown, ['classic', 'modern', 'classic (unavailable)']);
