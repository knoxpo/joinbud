/** Validate untrusted documents, apply configuration, switch a feature off and roll back. */
import assert from 'node:assert/strict';
import {
  configured,
  createFeatures,
  defineFeatures,
  type FeatureConfig,
  FeaturesError,
} from '@joinbud/features';
import {
  canonicalJson,
  parseConfig,
  parseJson,
  parseManifest,
  validateConfig,
  validateManifest,
} from '@joinbud/features/schema';

// #region engine
const definitions = defineFeatures(
  {
    'app.chat': { kind: 'boolean', default: false, safeDefault: false },
    'app.pageSize': {
      kind: 'number',
      schema: { min: 10, max: 100, integer: true },
      default: 20,
      safeDefault: 20,
      onExpired: 'last-known-good',
    },
  },
  { id: 'shop-1' },
);
const features = createFeatures({
  definitions,
  project: configured('shop'),
  environment: 'production',
});
// #endregion

// #region envelope
const first: FeatureConfig = {
  schemaVersion: 1,
  revision: 1,
  project: 'shop',
  environment: 'production',
  manifestId: 'shop-1',
  issuedAtMs: Date.UTC(2027, 0, 10),
  expiresAtMs: Date.UTC(2027, 0, 17),
  features: { 'app.chat': { assign: true }, 'app.pageSize': { assign: 50 } },
};
// #endregion

// #region receive
/** Put a document that arrived as text into effect, or throw and keep the previous one. */
function receive(text: string): number {
  const parsed = parseConfig(definitions, text);
  if (!parsed.ok) throw new FeaturesError('invalid-config', 'Not a configuration', parsed.issues);
  const result = features.apply(parsed.value);
  if (!result.ok) throw new FeaturesError('invalid-config', result.code, result.issues);
  return result.revision;
}

receive(JSON.stringify(first));
// #endregion

const at = (nowMs: number) => features.scope({ environment: 'production', nowMs });
const during = Date.UTC(2027, 0, 12);
assert.equal(at(during).isEnabled('app.chat'), true);
assert.throws(() => receive('{"revision": 2, "revision": 3}'), {
  code: 'invalid-config',
  issues: [{ path: '', code: 'duplicate-key' }],
});

// #region refused
console.log(features.apply({ ...first, revision: 2, features: { 'app.pageSize': { assign: 5 } } }));
// { ok: false, code: 'invalid',
//   issues: [{ path: 'features.app.pageSize.assign', code: 'invalid-value' }] }

console.log(features.apply({ ...first, revision: 2, environment: 'staging' }));
// { ok: false, code: 'scope-mismatch', issues: [] }

console.log(features.apply(first));
// { ok: false, code: 'stale-revision', issues: [], revision: 1 }

console.log(features.config?.revision); // 1: the accepted configuration is still in effect
// #endregion

assert.deepEqual(
  features.apply({ ...first, revision: 2, features: { 'app.pageSize': { assign: 5 } } }),
  {
    ok: false,
    code: 'invalid',
    issues: [{ path: 'features.app.pageSize.assign', code: 'invalid-value' }],
  },
);
assert.deepEqual(features.apply({ ...first, revision: 2, environment: 'staging' }), {
  ok: false,
  code: 'scope-mismatch',
  issues: [],
});
assert.deepEqual(features.apply(first), {
  ok: false,
  code: 'stale-revision',
  issues: [],
  revision: 1,
});
assert.equal(features.config?.revision, 1);

// #region expiry
const scope = features.scope({ environment: 'production', nowMs: Date.UTC(2027, 0, 12) });
scope.refreshTime(Date.UTC(2027, 0, 17));
console.log(scope.evaluate('app.chat').reason); // 'expired', so unavailable
console.log(scope.value('app.pageSize')); // 50: this feature keeps the last known value
// #endregion

assert.deepEqual(
  [scope.evaluate('app.chat').available, scope.evaluate('app.chat').reason],
  [false, 'expired'],
);
assert.equal(scope.value('app.pageSize'), 50);

// #region kill-switch
const stopped = features.apply({
  ...first,
  revision: 2,
  features: {
    ...first.features,
    'app.chat': { assign: true, killSwitch: true, killSwitchUntilMs: Date.UTC(2027, 0, 13) },
  },
});
if (!stopped.ok) console.error('Chat is still on:', stopped.code, stopped.issues);
// #endregion

assert.equal(at(during).evaluate('app.chat').reason, 'kill-switch');
assert.equal(at(Date.UTC(2027, 0, 13)).isEnabled('app.chat'), true);

// #region rollback
features.apply({ ...first, revision: 3, rollbackOf: 1 });
// #endregion

assert.equal(features.config?.revision, 3);
assert.equal(at(during).isEnabled('app.chat'), true);

// #region manifest
// Definitions are plain JSON, so another process can read them.
const file = canonicalJson(definitions);
const copy = parseManifest(file);
if (copy.ok) console.log(Object.keys(copy.value.features)); // ['app.chat', 'app.pageSize']
// #endregion

assert.ok(copy.ok);
assert.equal(canonicalJson(copy.value), file);

// #region bundle
/** Read one file that holds a manifest and its configuration, such as in a deployment tool. */
function readBundle(text: string) {
  const parsed = parseJson(text);
  if (!parsed.ok) return parsed;
  const bundle: { manifest?: unknown; config?: unknown } = Object(parsed.value);
  const manifest = validateManifest(bundle.manifest);
  return manifest.ok ? validateConfig(manifest.value, bundle.config) : manifest;
}

console.log(readBundle(canonicalJson({ manifest: definitions, config: first })).ok); // true
// #endregion

assert.equal(readBundle(canonicalJson({ manifest: definitions, config: first })).ok, true);
assert.deepEqual(readBundle('null'), { ok: false, issues: [{ path: '', code: 'unsafe-json' }] });
assert.deepEqual(readBundle('{'), { ok: false, issues: [{ path: '', code: 'unsafe-json' }] });
