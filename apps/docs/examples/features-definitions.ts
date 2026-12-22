/** Define every kind of feature, connect features to each other, and decide who may set them. */
import assert from 'node:assert/strict';
import {
  configured,
  createFeatures,
  defineFeatures,
  type FeatureConfig,
  FeaturesError,
} from '@joinbud/features';

// #region kinds
const editor = defineFeatures({
  'editor.comments': { kind: 'boolean', default: true, safeDefault: false },
  'editor.toolbar': {
    kind: 'variant',
    variants: ['full', 'compact'],
    default: 'full',
    safeDefault: 'full',
  },
  'editor.placeholder': {
    kind: 'string',
    schema: { maxBytes: 80 },
    default: 'Write something',
    safeDefault: '',
  },
  'editor.autosaveSeconds': {
    kind: 'number',
    schema: { min: 5, max: 600, integer: true },
    default: 30,
    safeDefault: 60,
  },
  'editor.upload': {
    kind: 'json',
    schema: {
      type: 'object',
      properties: {
        maxMegabytes: { type: 'number', min: 1 },
        types: { type: 'array', items: { type: 'string' } },
      },
      optional: ['types'],
    },
    default: { maxMegabytes: 25, types: ['image/png', 'image/jpeg'] },
    safeDefault: { maxMegabytes: 1 },
  },
});

const scope = createFeatures({ definitions: editor }).scope({
  environment: 'production',
  nowMs: Date.now(),
});
const seconds: number = scope.value('editor.autosaveSeconds');
const toolbar: 'full' | 'compact' = scope.variant('editor.toolbar');
const { maxMegabytes } = scope.value('editor.upload');
// #endregion

assert.deepEqual([seconds, toolbar, maxMegabytes], [30, 'full', 25]);
assert.throws(() => scope.lookup('editor.toolbar') && scope.isEnabled('editor.toolbar' as never), {
  code: 'wrong-kind',
});

// #region related
const related = defineFeatures({
  'search.index': { kind: 'boolean', default: false, safeDefault: false },
  // Available only while search.index is available and true.
  'search.suggestions': {
    kind: 'boolean',
    default: true,
    safeDefault: false,
    requires: [{ feature: 'search.index', equals: true }],
  },
  // At most one of these two is shown. The larger priority wins.
  'notice.survey': {
    kind: 'boolean',
    default: true,
    safeDefault: false,
    group: { name: 'notice', priority: 1 },
  },
  'notice.outage': {
    kind: 'boolean',
    default: true,
    safeDefault: false,
    group: { name: 'notice', priority: 10 },
  },
  // A client that lacks WebGPU gets the safe variant.
  'charts.renderer': {
    kind: 'variant',
    variants: ['canvas', 'gpu'],
    default: 'gpu',
    safeDefault: 'canvas',
    variantMetadata: { gpu: { requiredCapabilities: ['webgpu'] } },
  },
});

const page = createFeatures({ definitions: related }).scope({
  environment: 'production',
  nowMs: Date.now(),
  capabilities: [],
});
console.log(page.evaluate('search.suggestions').reason); // 'prerequisite'
console.log(page.evaluate('notice.survey').reason); // 'conflict'
console.log(page.evaluate('charts.renderer')); // 'canvas', status 'fallback'
// #endregion

assert.equal(page.evaluate('search.suggestions').reason, 'prerequisite');
assert.equal(page.evaluate('search.suggestions').available, false);
assert.equal(page.evaluate('notice.survey').reason, 'conflict');
assert.equal(page.isEnabled('notice.outage'), true);
const renderer = page.evaluate('charts.renderer');
assert.deepEqual(
  [renderer.value, renderer.status, renderer.reason, renderer.available],
  ['canvas', 'fallback', 'incompatible-variant', true],
);

// #region described
const described = defineFeatures({
  'checkout.wallet': {
    kind: 'boolean',
    default: false,
    safeDefault: false,
    description: 'Pay with a stored wallet.',
    purpose: ['release'],
    visibility: 'client-resolved',
    lifecycle: 'beta',
    owner: 'payments',
    reviewAtMs: Date.UTC(2027, 5, 1),
    links: ['https://example.com/tickets/412'],
  },
});
// #endregion

assert.equal(described.features['checkout.wallet'].owner, 'payments');

// #region invalid
try {
  defineFeatures({
    'app.export': {
      kind: 'boolean',
      default: false,
      safeDefault: false,
      requires: [{ feature: 'app.files', equals: true }],
    },
  });
} catch (error) {
  if (!(error instanceof FeaturesError)) throw error;
  console.error(error.code); // 'invalid-definitions'
  console.error(error.issues[0]);
  // { path: 'features.app.export.requires.0.feature', code: 'unknown-feature' }
}
// #endregion

assert.throws(
  () =>
    defineFeatures({
      a: {
        kind: 'boolean',
        default: false,
        safeDefault: false,
        requires: [{ feature: 'b', equals: true }],
      },
    }),
  (error) =>
    error instanceof FeaturesError &&
    error.code === 'invalid-definitions' &&
    error.issues[0].path === 'features.a.requires.0.feature' &&
    error.issues[0].code === 'unknown-feature',
);

// #region authority
const governed = defineFeatures(
  {
    // Policy may enforce a value over everyone else's choice.
    'editor.history': {
      kind: 'boolean',
      default: false,
      safeDefault: false,
      authority: { server: 'enforce', user: 'eligible-preference' },
      bootstrap: 'default',
    },
    // A user may choose a value.
    'app.theme': {
      kind: 'variant',
      variants: ['light', 'dark'],
      default: 'light',
      safeDefault: 'light',
      authority: { user: 'eligible-preference' },
    },
    // A tenant may switch it off, and nothing more.
    'files.publicLinks': {
      kind: 'boolean',
      default: true,
      safeDefault: false,
      authority: { tenant: 'restrict' },
    },
    'reports.audit': { kind: 'boolean', default: true, safeDefault: false },
  },
  { id: 'accounts-1', attributes: { plan: 'string' } },
);
// #endregion

// #region precedence
const policy: FeatureConfig = {
  schemaVersion: 1,
  revision: 1,
  project: 'accounts',
  environment: 'production',
  manifestId: 'accounts-1',
  features: {
    'editor.history': { enforce: true },
    'app.theme': { ruleAssignments: [{ id: 'everyone', value: 'light' }] },
    'reports.audit': { entitlement: { attribute: 'plan', op: 'eq', value: 'business' } },
  },
};
const engine = createFeatures({
  definitions: governed,
  project: configured('accounts'),
  environment: 'production',
  config: policy,
});
const user = engine.scope(
  {
    environment: 'production',
    nowMs: Date.now(),
    subjectId: 'user-17',
    attributes: { plan: 'free' },
  },
  { preferences: { 'app.theme': 'dark' } },
);

console.log(user.evaluate('app.theme')); // 'dark', reason 'preference'
// A choice against a feature is always stored, but it does not outrank policy.
console.log(user.setPreference('editor.history', false)); // { ok: true }
console.log(user.evaluate('editor.history')); // still true, reason 'enforced'
console.log(user.evaluate('reports.audit')); // unavailable, reason 'not-entitled'
// #endregion

assert.deepEqual(
  [user.evaluate('app.theme').value, user.evaluate('app.theme').reason],
  ['dark', 'preference'],
);
assert.deepEqual(user.preferences, { 'app.theme': 'dark', 'editor.history': false });
assert.deepEqual(
  [user.evaluate('editor.history').value, user.evaluate('editor.history').reason],
  [true, 'enforced'],
);
const audit = user.evaluate('reports.audit');
assert.deepEqual([audit.available, audit.value, audit.reason], [false, false, 'not-entitled']);
engine.apply({
  ...policy,
  revision: 2,
  features: { 'editor.history': { enforce: true, killSwitch: true } },
});
assert.equal(user.evaluate('editor.history').reason, 'kill-switch');
assert.deepEqual(
  engine.apply({ ...policy, revision: 3, features: { 'app.theme': { enforce: 'dark' } } }),
  {
    ok: false,
    code: 'invalid',
    issues: [{ path: 'features.app.theme.enforce', code: 'authority' }],
  },
);
