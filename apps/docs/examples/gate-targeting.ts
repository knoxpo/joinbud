/** Target features with conditions, percentage and weighted rollouts, and time windows. */
import assert from 'node:assert/strict';
import {
  configured,
  createFeatures,
  defineFeatures,
  type EvaluationContext,
  type FeatureConfig,
  type FeaturePolicy,
} from '@joinbud/gate';

// #region definitions
const definitions = defineFeatures(
  {
    'checkout.express': { kind: 'boolean', default: false, safeDefault: false },
    'checkout.layout': {
      kind: 'variant',
      variants: ['classic', 'compact', 'guided'],
      default: 'classic',
      safeDefault: 'classic',
    },
    'shop.sale': { kind: 'boolean', default: false, safeDefault: false },
  },
  {
    id: 'shop-1',
    attributes: { country: 'string', orders: 'number', roles: 'string[]' },
  },
);
// #endregion

// #region conditions
const express: FeaturePolicy = {
  // Nobody outside these countries gets the feature, whatever the rules say.
  eligibility: { attribute: 'country', op: 'in', value: ['DE', 'FR', 'IN'] },
  // Tried in order. The first rule that yields a value wins.
  ruleAssignments: [
    { id: 'staff', if: { attribute: 'roles', op: 'contains', value: 'staff' }, value: true },
    {
      id: 'loyal',
      if: {
        all: [
          { attribute: 'orders', op: 'gte', value: 10 },
          { not: { attribute: 'channel', op: 'eq', value: 'beta' } },
        ],
      },
      value: true,
    },
  ],
};
// #endregion

// #region weighted
const layout: FeaturePolicy = {
  ruleAssignments: [
    {
      id: 'layout-test',
      rollout: {
        key: 'layout-2027',
        identity: 'subjectId',
        allocations: [
          { value: 'compact', weightBps: 2_000 }, // 20%
          { value: 'guided', weightBps: 2_000 }, // 20%, and 60% get no value from this rule
        ],
        // 5% of people are kept out of every rollout that names this holdout.
        holdout: { key: 'no-experiments', percentageBps: 500 },
      },
    },
  ],
};
// #endregion

// #region window
const sale: FeaturePolicy = {
  assign: true,
  window: { startMs: Date.UTC(2027, 10, 26), endMs: Date.UTC(2027, 10, 30) },
};
// #endregion

// #region evaluate
const configuration: FeatureConfig = {
  schemaVersion: 1,
  revision: 1,
  project: 'shop',
  environment: 'production',
  manifestId: 'shop-1',
  features: { 'checkout.express': express, 'checkout.layout': layout, 'shop.sale': sale },
};
const features = createFeatures({
  definitions,
  project: configured('shop'),
  environment: 'production',
  config: configuration,
});

const visitor: EvaluationContext = {
  environment: 'production',
  nowMs: Date.UTC(2027, 10, 25),
  subjectId: 'user-17',
  channel: 'stable',
  attributes: { country: 'DE', orders: 12, roles: [] },
};
const scope = features.scope(visitor);
console.log(scope.evaluate('checkout.express').ruleId); // 'loyal'

// Without a channel, `not` stays unknown and the rule does not match.
const { channel: _, ...incomplete } = visitor;
console.log(features.scope(incomplete).evaluate('checkout.express').reason); // 'default'
// #endregion

assert.equal(scope.evaluate('checkout.express').ruleId, 'loyal');
assert.equal(features.scope(incomplete).evaluate('checkout.express').reason, 'default');
assert.equal(
  features.scope({ ...visitor, attributes: { orders: 12 } }).evaluate('checkout.express').reason,
  'not-eligible',
);
assert.equal(
  features
    .scope({ ...visitor, attributes: { country: 'IN', roles: ['staff'] } })
    .evaluate('checkout.express').ruleId,
  'staff',
);

// #region time
console.log(scope.evaluate('shop.sale').reason); // 'outside-window'
scope.refreshTime(Date.UTC(2027, 10, 26));
console.log(scope.isEnabled('shop.sale')); // true
// #endregion

assert.equal(scope.isEnabled('shop.sale'), true);
scope.refreshTime(Date.UTC(2027, 10, 30) - 1);
assert.equal(scope.isEnabled('shop.sale'), true);
scope.refreshTime(Date.UTC(2027, 10, 30));
assert.equal(scope.evaluate('shop.sale').reason, 'outside-window');

const counts = { classic: 0, compact: 0, guided: 0 };
for (let i = 0; i < 5_000; i++)
  counts[features.scope({ ...visitor, subjectId: `user-${i}` }).variant('checkout.layout')]++;
assert.ok(counts.compact > 850 && counts.compact < 1_050, JSON.stringify(counts));
assert.ok(counts.guided > 850 && counts.guided < 1_050, JSON.stringify(counts));

// #region growth
/** Who gets express checkout when a rollout has this size. */
function selected(percentageBps: number): string[] {
  const trial = createFeatures({
    definitions,
    project: configured('shop'),
    environment: 'production',
    config: {
      ...configuration,
      features: {
        'checkout.express': {
          ruleAssignments: [
            {
              id: 'gradual',
              rollout: { key: 'express', identity: 'subjectId', percentageBps, value: true },
            },
          ],
        },
      },
    },
  });
  return Array.from({ length: 1_000 }, (_, i) => `user-${i}`).filter((subjectId) =>
    trial.scope({ environment: 'production', nowMs: 0, subjectId }).isEnabled('checkout.express'),
  );
}

const first = selected(1_000); // 10%
const later = new Set(selected(2_500)); // 25%
console.log(first.every((id) => later.has(id))); // true: nobody lost the feature
// #endregion

assert.ok(first.length > 60 && first.length < 140, String(first.length));
assert.ok(later.size > 200 && later.size < 300, String(later.size));
assert.ok(first.every((id) => later.has(id)));
assert.equal(selected(0).length, 0);
assert.equal(selected(10_000).length, 1_000);

// #region segments
const segmented: FeatureConfig = {
  schemaVersion: 2,
  revision: 20,
  project: 'shop',
  environment: 'production',
  manifestId: 'shop-1',
  segments: {
    'beta-testers': { identity: 'subjectId', members: ['user-7', 'user-9'] },
    'loyal-germans': {
      if: {
        all: [
          { attribute: 'country', op: 'eq', value: 'DE' },
          { attribute: 'orders', op: 'gte', value: 10 },
        ],
      },
    },
  },
  features: {
    'checkout.express': {
      ruleAssignments: [
        {
          id: 'early',
          if: { any: [{ segment: 'beta-testers' }, { segment: 'loyal-germans' }] },
          value: true,
        },
      ],
    },
  },
};
// #endregion

{
  const engine = createFeatures({
    definitions,
    project: configured('shop'),
    environment: 'production',
    config: segmented,
  });
  const early = (subjectId: string, attributes = {}) =>
    engine
      .scope({ environment: 'production', nowMs: Date.UTC(2027, 1, 1), subjectId, attributes })
      .lookup('checkout.express').value;
  assert.equal(early('user-7'), true);
  assert.equal(early('user-8'), false);
  assert.equal(early('user-8', { country: 'DE', orders: 12 }), true);
}

// #region sticky
// The host stored this person's variant, so a later change of the weights does not move them.
const returning = features.scope(visitor, { assignments: { 'layout-2027': 'guided' } });
console.log(returning.variant('checkout.layout')); // 'guided'
// #endregion

assert.equal(returning.variant('checkout.layout'), 'guided');

// #region explain
const { steps } = features.scope(visitor).explain('checkout.express');
for (const { stage, outcome, id } of steps) console.log(stage, outcome, id ?? '');
// expiry pass
// eligibility pass
// rule miss staff
// rule match loyal
// candidate match rule
// #endregion

assert.deepEqual(
  steps
    .filter(({ stage }) => !['bootstrap', 'expiry'].includes(stage))
    .map(({ stage, outcome, id }) => [stage, outcome, id]),
  [
    ['eligibility', 'pass', undefined],
    ['rule', 'miss', 'staff'],
    ['rule', 'match', 'loyal'],
    ['candidate', 'match', 'rule'],
  ],
);
