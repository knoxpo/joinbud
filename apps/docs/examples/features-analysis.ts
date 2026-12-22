/** Compare two configurations, try the new one on sample contexts, and list stale features. */
import assert from 'node:assert/strict';
import { defineFeatures, type EvaluationContext, type FeatureConfig } from '@joinbud/features';
import { diffPolicies, simulate, staleFeatures } from '@joinbud/features/analysis';

// #region documents
const definitions = defineFeatures(
  {
    'app.home': {
      kind: 'variant',
      variants: ['classic', 'modern'],
      default: 'classic',
      safeDefault: 'classic',
      owner: 'web',
      reviewAtMs: Date.UTC(2027, 2, 1),
    },
    'app.export': { kind: 'boolean', default: false, safeDefault: false, owner: 'data' },
    'app.oldMenu': {
      kind: 'boolean',
      default: false,
      safeDefault: false,
      owner: 'web',
      lifecycle: 'deprecated',
    },
  },
  { id: 'shop-1', attributes: { plan: 'string' } },
);

const home = (percentageBps: number) => ({
  ruleAssignments: [
    {
      id: 'gradual',
      rollout: { key: 'home', identity: 'subjectId', value: 'modern', percentageBps },
    } as const,
  ],
});
const live: FeatureConfig = {
  schemaVersion: 1,
  revision: 4,
  project: 'shop',
  environment: 'production',
  manifestId: 'shop-1',
  features: { 'app.home': home(5_000), 'app.export': { assign: true } },
};
const draft: FeatureConfig = {
  ...live,
  revision: 5,
  features: {
    'app.home': home(1_000),
    'app.export': {
      assign: true,
      entitlement: { attribute: 'plan', op: 'eq', value: 'pro' },
    },
  },
};
// #endregion

// #region diff
for (const { feature, warnings } of diffPolicies(live.features, draft.features))
  console.log(feature, warnings);
// app.export []
// app.home [{ ruleId: 'gradual', effect: 'shrinks' }]
// #endregion

assert.deepEqual(
  diffPolicies(live.features, draft.features).map(({ feature, warnings }) => [feature, warnings]),
  [
    ['app.export', []],
    ['app.home', [{ ruleId: 'gradual', effect: 'shrinks' }]],
  ],
);

// #region simulate
// In practice, a sample of the contexts your server evaluated.
const sample: EvaluationContext[] = Array.from({ length: 200 }, (_, i) => ({
  environment: 'production',
  nowMs: Date.UTC(2027, 1, 1),
  subjectId: `user-${i}`,
  attributes: { plan: i % 4 === 0 ? 'pro' : 'free' },
}));

const changes = simulate(definitions, 'shop', sample, { config: live }, { config: draft });
const people: Record<string, number> = {};
for (const { feature } of changes) people[feature] = (people[feature] ?? 0) + 1;
console.log(people); // how many of the 200 would see a difference, by feature
// #endregion

assert.equal(people['app.export'], 150);
assert.ok(people['app.home'] > 50 && people['app.home'] < 110, String(people['app.home']));
for (const { feature, before, after, context } of changes) {
  if (feature === 'app.home') assert.deepEqual([before.value, after.value], ['modern', 'classic']);
  else {
    assert.equal(after.reason, 'not-entitled');
    assert.equal(sample[context].attributes?.plan, 'free');
  }
}

// #region stale
const now = Date.UTC(2027, 3, 1);
for (const { feature, owner, reasons } of staleFeatures(definitions, now, live))
  console.log(feature, owner, reasons);
// app.home web ['review-due']
// app.export data ['same-for-everyone']
// app.oldMenu web ['end-of-life']
// #endregion

assert.deepEqual(staleFeatures(definitions, now, live), [
  { feature: 'app.home', owner: 'web', reasons: ['review-due'] },
  { feature: 'app.export', owner: 'data', reasons: ['same-for-everyone'] },
  { feature: 'app.oldMenu', owner: 'web', reasons: ['end-of-life'] },
]);
