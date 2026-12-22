/** Offer the control plane over HTTP, with sign-in by the host, and feed an engine from it. */
import assert from 'node:assert/strict';
import { configured, createFeatures, defineFeatures } from '@joinbud/features';
import { connect, httpProvider } from '@joinbud/features/providers';
import { type Authorize, createControlPlane } from '@joinbud/features-server/control';
import { createFeaturesHandler } from '@joinbud/features-server/handler';
import { memoryControlStore } from '@joinbud/features-server/memory';
import { authorizeByRole } from '@joinbud/features-server/roles';

// #region control
const definitions = defineFeatures({
  'app.home': {
    kind: 'variant',
    variants: ['classic', 'modern'],
    default: 'classic',
    safeDefault: 'classic',
    visibility: 'client-resolved',
  },
  // Not marked, so clients never see its policy.
  'pricing.engine': { kind: 'boolean', default: false, safeDefault: false },
});

const staff = authorizeByRole(({ id }) => {
  if (id === 'dana') return ['developer'];
  if (id === 'olga') return ['reviewer', 'release-operator'];
  return [];
});
const authorize: Authorize = (principal, permission, scope) => {
  // The scope comes from the URL, so refuse those that do not exist.
  if (scope.project !== 'shop' || scope.environment !== 'production') return false;
  // Every signed-in customer may read the public part and report a status.
  if (permission === 'client' || permission === 'report') return scope.tenantId === undefined;
  return staff(principal, permission, scope);
};

const control = createControlPlane({
  store: memoryControlStore(),
  authorize,
  manifest: ({ project }) => (project === 'shop' ? definitions : undefined),
});
// #endregion

// #region handler
const site = 'https://shop.example';
// Stands for your session store.
const sessions = new Map([
  ['s-dana', 'dana'],
  ['s-olga', 'olga'],
  ['s-uma', 'uma'],
]);

const features = createFeaturesHandler({
  control,
  basePath: '/api',
  authenticate(request) {
    // Cookies are sent by other sites' pages too, so refuse changes that do not come from ours.
    if (request.method !== 'GET' && request.headers.get('origin') !== site) return null;
    const session = /(?:^|; )session=([\w-]+)/.exec(request.headers.get('cookie') ?? '')?.[1];
    const id = session && sessions.get(session);
    return id ? { id } : null;
  },
  onError: (error) => console.error('Control plane failed', error),
});

// The shape that Bun, Deno, edge runtimes and most server frameworks accept.
async function answer(request: Request): Promise<Response> {
  if (new URL(request.url).pathname.startsWith('/api/projects/')) return features(request);
  return new Response('Not found', { status: 404 });
}
// #endregion

// #region call
const base = `${site}/api/projects/shop/environments/production`;

/** Send JSON as a signed-in user. */
function send(user: string, method: string, path: string, body?: object) {
  return answer(
    new Request(`${base}/${path}`, {
      method,
      headers: { cookie: `session=s-${user}`, origin: site, 'content-type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }),
  );
}

const created = await send('dana', 'POST', 'drafts', {
  features: { 'app.home': { assign: 'modern' }, 'pricing.engine': { assign: true } },
});
const { id, digest } = await created.json();
await send('olga', 'POST', `drafts/${id}/approve`, { digest });
const published = await send('olga', 'POST', `drafts/${id}/publish`, {
  expectedRevision: 0,
  reason: 'New home page',
});
console.log(published.status); // 200
// #endregion
assert.deepEqual([created.status, published.status], [200, 200]);

// #region errors
const refused = await send('dana', 'POST', 'rollback', {
  to: 1,
  expectedRevision: 1,
  reason: 'Try it',
});
console.log(refused.status, await refused.json()); // 403 { error: { code: 'denied' } }
// #endregion
assert.equal(refused.status, 403);
const invalid = await send('dana', 'POST', 'drafts', { features: { 'app.home': { assign: 'x' } } });
assert.equal(invalid.status, 422);
assert.deepEqual(await invalid.json(), {
  error: {
    code: 'invalid',
    issues: [{ path: 'features.app.home.assign', code: 'invalid-value' }],
  },
});
const foreign = new Request(`${base}/drafts`, {
  method: 'POST',
  headers: { cookie: 'session=s-dana', origin: 'https://other.example' },
});
assert.equal((await answer(foreign)).status, 401);
const form = new Request(`${base}/drafts`, {
  method: 'POST',
  headers: { cookie: 'session=s-dana', origin: site, 'content-type': 'text/plain' },
  body: '{}',
});
assert.equal((await answer(form)).status, 415);

// #region engine
const engine = createFeatures({
  definitions,
  project: configured('shop'),
  environment: 'production',
});
const statuses: number[] = [];
const connection = connect(
  engine,
  httpProvider({
    url: `${base}/client-config`,
    // In a browser: (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(10_000) })
    async fetch(url, { headers }) {
      const response = await answer(
        new Request(url, { headers: { ...headers, cookie: 'session=s-uma' } }),
      );
      statuses.push(response.status);
      return response;
    },
  }),
);
await connection.settled;
await connection.refresh(); // Sends the ETag, and gets 304 without a body.
console.log(statuses); // [200, 304]

const { state, revision } = connection.status;
await send('uma', 'POST', 'reports', { client: 'browser-7', state, revision });
await connection.close();
// #endregion
assert.deepEqual(statuses, [200, 304]);
assert.equal(revision, 1);
assert.deepEqual(engine.config?.features, { 'app.home': { assign: 'modern' } });
const spread = await control.propagation(
  { id: 'olga' },
  { project: 'shop', environment: 'production' },
);
assert.deepEqual([spread.current, spread.clients], [1, 1]);
