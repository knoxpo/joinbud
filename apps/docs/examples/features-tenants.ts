/** Serve many tenants from one engine: each request sees only its own tenant's configuration. */
import assert from 'node:assert/strict';
import { configured, createFeatures, defineFeatures } from '@joinbud/features';
import { parseTenantConfig, validateTenantConfig } from '@joinbud/features/schema';

// #region engine
const definitions = defineFeatures(
  {
    // A tenant may switch public links off. Until its configuration is loaded, they stay off.
    'files.publicLinks': {
      kind: 'boolean',
      default: true,
      safeDefault: false,
      authority: { tenant: 'restrict' },
      bootstrap: 'unavailable',
    },
    // A tenant may choose the view its people start with.
    'files.view': {
      kind: 'variant',
      variants: ['list', 'grid'],
      default: 'list',
      safeDefault: 'list',
      authority: { tenant: 'assign' },
    },
    'files.search': { kind: 'boolean', default: false, safeDefault: false },
  },
  { id: 'files-1' },
);

// One engine for the whole process.
const features = createFeatures({
  definitions,
  project: configured('files'),
  environment: 'production',
  config: {
    schemaVersion: 1,
    revision: 1,
    project: 'files',
    environment: 'production',
    manifestId: 'files-1',
    features: {
      'files.search': {
        ruleAssignments: [
          {
            id: 'half-of-tenants',
            // Everyone in a tenant gets the same answer.
            rollout: { key: 'search', identity: 'tenantId', percentageBps: 5_000, value: true },
          },
        ],
      },
    },
  },
});
// #endregion

// #region storage
// Stands for a database: the latest configuration of each tenant, as text.
const stored = new Map<string, string>();

const envelope = (tenantId: string, revision: number) => ({
  schemaVersion: 1,
  revision,
  project: 'files',
  environment: 'production',
  manifestId: 'files-1',
  tenantId,
});
// #endregion

// #region load
const loaded = new Set<string>();

/** Load a tenant's configuration once. A tenant that never saved settings gets an empty one. */
function loadTenant(tenantId: string): void {
  if (loaded.has(tenantId)) return;
  const text = stored.get(tenantId);
  const config = text
    ? parseTenantConfig(definitions, text)
    : validateTenantConfig(definitions, { ...envelope(tenantId, 1), features: {} });
  if (!config.ok) throw new Error(`Stored configuration of ${tenantId} is invalid`);
  // The second argument is the tenant this document has to belong to.
  const result = features.apply(config.value, tenantId);
  if (!result.ok) throw new Error(`Configuration of ${tenantId} refused: ${result.code}`);
  loaded.add(tenantId);
}
// #endregion

// #region request
/** What your authentication knows about a request. Never read it from the request body. */
interface Session {
  userId: string;
  tenantId: string;
}

function createLink(session: Session, fileId: string): Response {
  loadTenant(session.tenantId);
  const scope = features.scope(
    {
      environment: 'production',
      nowMs: Date.now(),
      subjectId: session.userId,
      tenantId: session.tenantId,
    },
    { pinned: true }, // One configuration for the whole request.
  );
  try {
    if (!scope.isEnabled('files.publicLinks'))
      return Response.json({ error: 'Public links are switched off' }, { status: 403 });
    // Check here that this user may share this file. The feature does not decide that.
    return Response.json({ link: `/public/${fileId}`, view: scope.variant('files.view') });
  } finally {
    scope.dispose();
  }
}
// #endregion

// #region settings
/** Save what an administrator of a tenant chose. `choices` is untrusted, and replaces all earlier ones. */
function saveSettings(session: Session, choices: unknown): Response {
  loadTenant(session.tenantId);
  const text = stored.get(session.tenantId);
  const current = text ? parseTenantConfig(definitions, text) : undefined;
  const revision = (current?.ok ? current.value.revision : 1) + 1;
  // The server writes the envelope, so the input cannot name another tenant.
  const next = validateTenantConfig(definitions, {
    ...envelope(session.tenantId, revision),
    features: choices,
  });
  if (!next.ok) return Response.json({ issues: next.issues }, { status: 400 });
  stored.set(session.tenantId, JSON.stringify(next.value));
  const result = features.apply(next.value, session.tenantId);
  if (!result.ok) throw new Error(`Saved, but not in effect: ${result.code}`);
  return Response.json({ revision });
}
// #endregion

// #region use
const alder = { userId: 'user-1', tenantId: 'alder' };
const birch = { userId: 'user-2', tenantId: 'birch' };

saveSettings(alder, { 'files.publicLinks': { deny: true } });
saveSettings(birch, { 'files.view': { assign: 'grid' } });

console.log(createLink(alder, 'a-9').status); // 403
console.log(createLink(birch, 'b-4').status); // 200
// #endregion

assert.equal(createLink(alder, 'a-9').status, 403);
assert.deepEqual(await createLink(birch, 'b-4').json(), { link: '/public/b-4', view: 'grid' });
const other = createLink({ userId: 'user-3', tenantId: 'cedar' }, 'c-1');
assert.deepEqual(await other.json(), { link: '/public/c-1', view: 'list' });

// A tenant with `restrict` cannot assign, and none can touch a feature without tenant authority.
const refused = saveSettings(alder, {
  'files.publicLinks': { assign: true },
  'files.search': { deny: true },
});
assert.equal(refused.status, 400);
assert.deepEqual(await refused.json(), {
  issues: [
    { path: 'features.files.publicLinks.assign', code: 'authority' },
    { path: 'features.files.search.deny', code: 'authority' },
  ],
});
assert.equal(createLink(alder, 'a-9').status, 403);

// #region isolation
const document = { ...envelope('birch', 9), features: { 'files.publicLinks': { deny: true } } };
console.log(features.apply(document, 'alder')); // { ok: false, code: 'scope-mismatch', issues: [] }
console.log(features.apply(document).ok); // false: not a project configuration either
// #endregion

assert.deepEqual(features.apply(document, 'alder'), {
  ok: false,
  code: 'scope-mismatch',
  issues: [],
});
assert.equal(features.apply(document).ok, false);

const searching = (tenantId: string, subjectId: string) =>
  features
    .scope({ environment: 'production', nowMs: 0, tenantId, subjectId })
    .isEnabled('files.search');
for (const tenant of ['alder', 'birch', 'cedar'])
  assert.equal(searching(tenant, 'user-1'), searching(tenant, 'user-2'));

// #region evict
/** Bound memory: forget a tenant that has not been seen for a while. */
function forgetTenant(tenantId: string): void {
  loaded.delete(tenantId);
  features.removeTenant(tenantId);
}

forgetTenant('alder');
// #endregion

const context = { environment: 'production', nowMs: 0, tenantId: 'alder' };
// The denial is gone, but the feature waits for the tenant's configuration.
assert.equal(features.scope(context).evaluate('files.publicLinks').reason, 'not-ready');
assert.equal(createLink(alder, 'a-9').status, 403);
assert.equal(features.scope(context).evaluate('files.publicLinks').reason, 'tenant-denied');
features.dispose();
