/** Define two typed features, read them, and turn them on for some people with a configuration. */
import assert from 'node:assert/strict';
import { configured, createFeatures, defineFeatures, type FeatureConfig } from '@joinbud/features';

// #region define
const definitions = defineFeatures(
  {
    'app.export': { kind: 'boolean', default: false, safeDefault: false },
    'app.home': {
      kind: 'variant',
      variants: ['classic', 'modern'],
      default: 'classic',
      safeDefault: 'classic',
    },
  },
  { id: 'shop-1', attributes: { plan: 'string' } },
);
// #endregion

// #region read
const features = createFeatures({
  definitions,
  project: configured('shop'),
  environment: 'production',
});
const scope = features.scope({
  environment: 'production',
  nowMs: Date.now(),
  subjectId: 'user-17',
  attributes: { plan: 'pro' },
});

console.log(scope.isEnabled('app.export')); // false
console.log(scope.variant('app.home')); // 'classic'
// #endregion

assert.equal(scope.isEnabled('app.export'), false);
assert.equal(scope.variant('app.home'), 'classic');
assert.equal(scope.evaluate('app.home').reason, 'default');

// #region subscribe
const shown: string[] = [];
const stop = scope.subscribe('app.home', ({ available, value }) => {
  shown.push(available ? value : 'nothing');
});
// #endregion

// #region apply
const configuration: FeatureConfig = {
  schemaVersion: 1,
  revision: 1,
  project: 'shop',
  environment: 'production',
  manifestId: 'shop-1',
  features: {
    'app.export': {
      ruleAssignments: [
        { id: 'paying', if: { attribute: 'plan', op: 'eq', value: 'pro' }, value: true },
      ],
    },
    'app.home': { assign: 'modern' },
  },
};

const result = features.apply(configuration);
if (!result.ok) console.error(result.code, result.issues);

console.log(scope.isEnabled('app.export')); // true
console.log(shown); // ['modern']
// #endregion

assert.deepEqual(result, { ok: true, revision: 1, changed: ['app.export', 'app.home'] });
assert.equal(scope.isEnabled('app.export'), true);
assert.deepEqual(shown, ['modern']);

// #region decision
const decision = scope.evaluate('app.export');
console.log(decision.available, decision.value, decision.reason, decision.ruleId);
// true true 'rule' 'paying'
// #endregion

assert.deepEqual(
  [decision.available, decision.value, decision.reason, decision.ruleId],
  [true, true, 'rule', 'paying'],
);

// #region dispose
stop();
scope.dispose();
// #endregion

assert.throws(() => scope.isEnabled('app.export'), { code: 'disposed' });
