/** Let users try features themselves: list the choices, save them, merge them at sign-in and drop them when a feature is finished. */
import assert from 'node:assert/strict';
import {
  configured,
  createFeatures,
  defineFeatures,
  type FeatureScope,
  FeaturesError,
  type JsonValue,
} from '@joinbud/features';
import {
  choosePreference,
  listLabs,
  mergePreferences,
  type Preferences,
  prunePreferences,
} from '@joinbud/features/labs';

// #region define
const definitions = defineFeatures({
  'search.instant': {
    kind: 'boolean',
    default: false,
    safeDefault: false,
    visibility: 'client-resolved',
    authority: { user: 'eligible-preference' },
    labs: {
      label: 'Instant search',
      description: 'Shows results while you type.',
      feedbackUrl: 'https://example.com/feedback',
    },
  },
  'cart.layout': {
    kind: 'variant',
    variants: ['classic', 'compact', 'wide'],
    default: 'classic',
    safeDefault: 'classic',
    visibility: 'client-resolved',
    authority: { user: 'eligible-preference' },
    labs: {
      label: 'Compact cart',
      optInVariant: 'compact',
      optOutVariant: 'classic',
      channels: ['beta'],
    },
  },
});
// #endregion

// #region scope
const features = createFeatures({
  definitions,
  project: configured('shop'),
  environment: 'production',
});
const visitor = {
  anonymousId: 'visitor-7',
  environment: 'production',
  channel: 'beta',
  nowMs: Date.now(),
};
const scope = features.scope(visitor);
// #endregion

// #region list
function labsPage() {
  return listLabs(scope).map((entry) => ({
    label: entry.label,
    // What the user chose, which may differ from what they get.
    chosen: entry.preference === entry.optIn,
    active: entry.active,
    disabled: !entry.editable || !entry.decision.available,
  }));
}
// #endregion

assert.deepEqual(labsPage(), [
  { label: 'Instant search', chosen: false, active: false, disabled: false },
  { label: 'Compact cart', chosen: false, active: false, disabled: false },
]);

// #region save
// Stands for a table on your server.
const stored = new Map<string, Preferences>();

// Bound to one user, so a late save cannot land in somebody else's row.
const saveFor = (userId: string) => async (preferences: Preferences) => {
  stored.set(userId, preferences);
};
// #endregion

// #region choose
async function choose(
  target: FeatureScope,
  key: string,
  value: JsonValue | undefined,
  save: (preferences: Preferences) => Promise<void>,
) {
  try {
    const result = await choosePreference(target, key, value, save);
    return result.ok ? 'saved' : result.code;
  } catch (error) {
    // The user or their preferences were replaced before this choice was saved.
    if (error instanceof FeaturesError && error.code === 'superseded') return 'superseded';
    // Storing failed. The scope shows the last stored choice again.
    return 'not saved';
  }
}
// #endregion

assert.equal(await choose(scope, 'search.instant', true, saveFor('visitor-7')), 'saved');
assert.equal(scope.isEnabled('search.instant'), true);
assert.equal(await choose(scope, 'cart.layout', 'wide', saveFor('visitor-7')), 'invalid-value');
const offline = async () => {
  throw new Error('offline');
};
assert.equal(await choose(scope, 'cart.layout', 'compact', offline), 'not saved');
assert.equal(scope.variant('cart.layout'), 'classic');
const early = choose(scope, 'cart.layout', 'compact', saveFor('visitor-7'));
scope.replacePreferences({ 'search.instant': true });
assert.equal(await early, 'superseded');
assert.deepEqual(stored.get('visitor-7'), { 'search.instant': true });

// #region policy
features.apply({
  schemaVersion: 1,
  revision: 1,
  project: 'shop',
  environment: 'production',
  manifestId: 'default',
  features: { 'search.instant': { killSwitch: true } },
});
// #endregion

assert.deepEqual(labsPage()[0], {
  label: 'Instant search',
  chosen: true,
  active: false,
  disabled: true,
});
assert.equal(await choose(scope, 'search.instant', true, saveFor('visitor-7')), 'unavailable');
assert.deepEqual(scope.preferences, { 'search.instant': true });

stored.set('user-1', { 'cart.layout': 'compact' });
// #region sign-in
// Call this only when the visitor and the account are the same person.
async function signIn(userId: string) {
  const merged = mergePreferences(definitions, scope.preferences, stored.get(userId) ?? {});
  // Saved first, so that this cannot overwrite a choice the user makes right after signing in.
  await saveFor(userId)(merged);
  scope.updateContext({ ...scope.context, subjectId: userId });
  scope.replacePreferences(merged);
}
// #endregion

await signIn('user-1');
const both = { 'search.instant': true, 'cart.layout': 'compact' };
assert.deepEqual(stored.get('user-1'), both);
assert.equal(scope.variant('cart.layout'), 'compact');

// #region finished
const nextRelease = defineFeatures({
  'search.instant': {
    kind: 'boolean',
    default: true,
    safeDefault: false,
    visibility: 'client-resolved',
    authority: { user: 'eligible-preference' },
    labs: { label: 'Instant search', graduated: true },
  },
});
const worthKeeping = prunePreferences(nextRelease, stored.get('user-1') ?? {});
// #endregion

assert.deepEqual(worthKeeping, {});
features.dispose();
