/** Use feature decisions as JoinBud Delta signals, in computed values and effects. */
import assert from 'node:assert/strict';
import { computed, createReactiveScope, effect, flushEffects } from '@joinbud/delta';
import { configured, createFeatures, defineFeatures } from '@joinbud/features';
import { featureSignal } from '@joinbud/features-delta';

// #region signals
const definitions = defineFeatures(
  {
    'shop.express': { kind: 'boolean', default: false, safeDefault: false },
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
const features = engine.scope({ environment: 'production', nowMs: Date.now(), subjectId: 'u-1' });

const express = featureSignal(features, 'shop.express');
const home = featureSignal(features, 'shop.home');
// #endregion

// #region computed
const layout = computed(() => {
  const { available, value } = express();
  return `${home().value}${available && value ? ' with express checkout' : ''}`;
});
// #endregion

// #region effect
const rendered: string[] = [];
const page = createReactiveScope();
page.run(() => effect(() => void rendered.push(layout())));
page.activate();
flushEffects(page); // effects run on a microtask; flush to run them now
// #endregion

// #region change
// One configuration changes both features. The computed value never sees only one of them.
engine.apply({
  schemaVersion: 1,
  project: 'shop',
  environment: 'production',
  manifestId: definitions.id,
  revision: 1,
  features: { 'shop.express': { assign: true }, 'shop.home': { assign: 'modern' } },
});
console.log(layout()); // modern with express checkout
// #endregion

flushEffects(page);
assert.deepEqual(rendered, ['classic', 'modern with express checkout']);
assert.equal(featureSignal(features, 'shop.home'), home);

// #region end
page.dispose(); // stops the effects
features.dispose(); // ends the subscriptions of the signals
// #endregion

assert.equal(layout(), 'modern with express checkout'); // the last decisions stay readable
