/** Decide features for one request on the server and start the browser from the same decisions. */
import assert from 'node:assert/strict';
import {
  configured,
  createFeatures,
  defineFeatures,
  type FeatureConfig,
  type TenantConfig,
} from '@joinbud/features';
import { type HydratedFeatures, hydrateFeatures } from '@joinbud/features/hydration';
import { clientConfig, projectFeatures, serializeForHtml } from '@joinbud/features-server';

// #region define
// Shared by the server and the browser.
const definitions = defineFeatures({
  'app.search': {
    kind: 'boolean',
    default: false,
    safeDefault: false,
    visibility: 'client-resolved', // the browser may get the policy and decide itself
  },
  'app.banner': {
    kind: 'string',
    default: '',
    safeDefault: '',
    visibility: 'server-resolved', // the browser gets the value only
    authority: { tenant: 'assign' },
  },
  'billing.newLedger': { kind: 'boolean', default: false, safeDefault: false }, // private
});
// #endregion

// #region engine
// One engine for the process. It holds the project's configuration and those of all tenants.
const features = createFeatures({
  definitions,
  project: configured('shop'),
  environment: 'production',
});
// #endregion

const config: FeatureConfig = {
  schemaVersion: 1,
  revision: 1,
  project: 'shop',
  environment: 'production',
  manifestId: 'default',
  features: { 'app.search': { assign: true }, 'billing.newLedger': { assign: true } },
};
assert.ok(features.apply(config).ok);
const banner = '</script><b>Sale</b>';
const north: TenantConfig = {
  ...config,
  tenantId: 'north',
  features: { 'app.banner': { assign: banner } },
};
const south: TenantConfig = { ...config, tenantId: 'south', features: {} };

// #region tenants
function loadTenant(tenantId: string, config: unknown) {
  const result = features.apply(config, tenantId);
  // A stale revision only means that the engine already has this one or a newer one.
  if (!result.ok && result.code !== 'stale-revision')
    throw new Error(`Configuration of ${tenantId} refused: ${result.code}`);
}
// #endregion

loadTenant('north', north);
loadTenant('south', south);
loadTenant('south', south); // unchanged: no error
assert.throws(() => loadTenant('south', { ...north, revision: 2 }), /scope-mismatch/);

// #region request
/** What your session check found out. Never take it from the request without checking. */
interface Session {
  readonly userId: string;
  readonly tenantId: string;
}

function page(session: Session): Response {
  const scope = features.scope(
    {
      environment: 'production',
      subjectId: session.userId,
      tenantId: session.tenantId,
      nowMs: Date.now(),
    },
    { pinned: true }, // one revision for the whole request
  );
  try {
    const json = serializeForHtml(projectFeatures(scope, { audience: 'home' }));
    return new Response(`<script type="application/json" id="features">${json}</script>`, {
      headers: { 'content-type': 'text/html', 'cache-control': 'private, no-store' },
    });
  } finally {
    scope.dispose();
  }
}
// #endregion

const html = await page({ userId: 'user-1', tenantId: 'north' }).text();
const json = html.slice(html.indexOf('>') + 1, html.lastIndexOf('</script>'));
assert.equal(html.match(/<\/script>/g)?.length, 1);
assert.equal(html.includes('newLedger'), false);

// #region browser
/** `json` is the text of the script element: `document.getElementById('features')`. */
function startFeatures(json: string, tenantId: string) {
  return hydrateFeatures(definitions, JSON.parse(json), {
    environment: 'production',
    tenantId,
    audience: 'home',
  });
}
// #endregion

const hydrated = startFeatures(json, 'north');
assert.equal(hydrated.isEnabled('app.search'), true);
assert.equal(hydrated.value('app.banner'), banner);
assert.equal(hydrated.evaluate('app.search').reason, 'projected');
assert.equal(hydrated.evaluate('billing.newLedger').available, false);
assert.throws(() => startFeatures(json, 'south'), { code: 'invalid-projection' });

// #region update
/** After a navigation that brought new data. False when what the page has is newer. */
function receive(hydrated: HydratedFeatures, projection: unknown) {
  return hydrated.update(projection);
}
// #endregion

assert.equal(receive(hydrated, { ...JSON.parse(json), nowMs: 1 }), false);
assert.equal(receive(hydrated, { ...JSON.parse(json), revision: 2 }), true);

// #region public-config
/** On the server: the configuration without the policies of features the browser cannot decide. */
const publicConfig = () => features.config && clientConfig(definitions, features.config);
// #endregion

assert.deepEqual(publicConfig()?.features, { 'app.search': { assign: true } });

// #region follow
/** In the browser, after the first render: decide `client-resolved` features here from now on. */
function decideLocally(
  hydrated: HydratedFeatures<typeof definitions.features>,
  config: unknown,
  user: { readonly subjectId: string; readonly tenantId: string },
) {
  const local = createFeatures({
    definitions,
    project: configured('shop'),
    environment: 'production',
    config,
  });
  const scope = local.scope({
    ...user, // the same as on the server
    environment: 'production',
    nowMs: Date.now(),
  });
  hydrated.follow(scope);
  return local;
}
// #endregion

const heard: boolean[] = [];
hydrated.subscribe('app.search', ({ value }) => heard.push(value));
const local = decideLocally(hydrated, publicConfig(), {
  subjectId: 'user-1',
  tenantId: 'north',
});
assert.equal(hydrated.isEnabled('app.search'), true);
local.apply({ ...config, revision: 2, features: { 'app.search': { killSwitch: true } } });
assert.equal(hydrated.isEnabled('app.search'), false);
assert.deepEqual(heard, [false]);
assert.equal(hydrated.value('app.banner'), banner); // still the server's
hydrated.dispose();
local.dispose();
features.dispose();
