/** Test code that depends on features with forced values, a fixed clock and isolated engines. */
import assert from 'node:assert/strict';
import {
  configured,
  createFeatures,
  defineFeatures,
  type FeatureConfig,
  type FeatureReader,
} from '@joinbud/features';
import { createTestFeatures } from '@joinbud/features/testing';

// #region code
const definitions = defineFeatures(
  {
    'cart.api': { kind: 'boolean', default: true, safeDefault: false },
    'cart.savings': {
      kind: 'boolean',
      default: false,
      safeDefault: false,
      requires: [{ feature: 'cart.api', equals: true }],
    },
    'cart.button': {
      kind: 'variant',
      variants: ['plain', 'sticky'],
      default: 'plain',
      safeDefault: 'plain',
      variantMetadata: { sticky: { requiredCapabilities: ['css-sticky'] } },
    },
  },
  { id: 'cart-1' },
);

/** The code under test takes a reader, so a test can pass its own. */
function cartLines(features: FeatureReader<typeof definitions.features>): string[] {
  const lines = [`button: ${features.variant('cart.button')}`];
  if (features.isEnabled('cart.savings')) lines.push('You saved 4.00');
  return lines;
}
// #endregion

// #region force
const { scope } = createTestFeatures(definitions, {
  values: { 'cart.savings': true, 'cart.button': 'sticky' },
  context: { capabilities: ['css-sticky'], subjectId: 'user-1' },
});
console.log(cartLines(scope)); // ['button: sticky', 'You saved 4.00']
// #endregion

assert.deepEqual(cartLines(scope), ['button: sticky', 'You saved 4.00']);
assert.equal(scope.evaluate('cart.savings').reason, 'override');
assert.equal(scope.context.nowMs, 0);

// #region rules-hold
// A forced value does not get past capabilities, prerequisites and exclusion groups.
const limited = createTestFeatures(definitions, {
  values: { 'cart.api': false, 'cart.savings': true, 'cart.button': 'sticky' },
});
console.log(cartLines(limited.scope)); // ['button: plain']
console.log(limited.scope.evaluate('cart.savings').reason); // 'prerequisite'
// #endregion

assert.deepEqual(cartLines(limited.scope), ['button: plain']);
assert.equal(limited.scope.evaluate('cart.savings').reason, 'prerequisite');
assert.equal(limited.scope.evaluate('cart.button').status, 'fallback');

// #region policy
/** An engine with a real configuration, for testing rules, windows and kill switches. */
function withPolicy(policy: FeatureConfig['features']) {
  return createFeatures({
    definitions,
    project: configured('cart'),
    environment: 'test',
    config: {
      schemaVersion: 1,
      revision: 1,
      project: 'cart',
      environment: 'test',
      manifestId: 'cart-1',
      features: policy,
    },
  });
}

const monday = Date.UTC(2027, 0, 4);
const engine = withPolicy({ 'cart.savings': { assign: true, window: { startMs: monday } } });
const early = engine.scope({ environment: 'test', nowMs: monday - 1 });
console.log(early.isEnabled('cart.savings')); // false
early.refreshTime(monday);
console.log(early.isEnabled('cart.savings')); // true
// #endregion

assert.equal(early.isEnabled('cart.savings'), true);
early.refreshTime(monday - 1);
assert.equal(early.evaluate('cart.savings').reason, 'outside-window');

// #region change
const seen: boolean[] = [];
early.subscribe('cart.savings', ({ available }) => seen.push(available));
early.refreshTime(monday); // Listeners run before this returns, so there is nothing to await.
console.log(seen); // [true]
engine.dispose();
// #endregion

assert.deepEqual(seen, [true]);
assert.throws(
  () =>
    createFeatures({
      definitions,
      environment: 'production',
      overrides: { 'cart.savings': true },
    }),
  { code: 'overrides-forbidden' },
);
