/** Manage features from a script with the admin client, and show the React console. */
import assert from 'node:assert/strict';
import { defineFeatures } from '@joinbud/features';
import { AdminError, createAdminClient } from '@joinbud/features-admin';
import { FeatureConsole } from '@joinbud/features-admin/ui';
import { createControlPlane, type Permission } from '@joinbud/features-server/control';
import { createFeaturesHandler } from '@joinbud/features-server/handler';
import { memoryControlStore } from '@joinbud/features-server/memory';
import { authorizeByRole, type Role, rolePermissions } from '@joinbud/features-server/roles';
import { renderToString } from 'react-dom/server';

// #region server
// Your server, in short. The guide to the HTTP handler shows a cookie sign-in with an origin check.
const definitions = defineFeatures({
  'app.home': {
    kind: 'variant',
    variants: ['classic', 'modern'],
    default: 'classic',
    safeDefault: 'classic',
  },
});
const roles: Record<string, readonly Role[]> = {
  dana: ['developer'],
  olga: ['reviewer', 'release-operator'],
};
const tokens = new Map([
  ['token-of-dana', 'dana'],
  ['token-of-olga', 'olga'],
]);
const handler = createFeaturesHandler({
  basePath: '/api',
  control: createControlPlane({
    store: memoryControlStore(),
    authorize: authorizeByRole(({ id }) => roles[id] ?? []),
    manifest: ({ project }) => (project === 'shop' ? definitions : undefined),
  }),
  authenticate(request) {
    const id = tokens.get(request.headers.get('authorization')?.replace('Bearer ', '') ?? '');
    return id ? { id } : null;
  },
});
// #endregion

// #region client
const clientFor = (token: string) =>
  createAdminClient({
    baseUrl: 'https://shop.example/api', // Where the handler is mounted, without /projects.
    scope: { project: 'shop', environment: 'production' },
    // Adds the sign-in. Over a network, call fetch(url, ...) here, with a timeout.
    fetch: (url, init) => {
      const headers = new Headers(init.headers);
      headers.set('authorization', `Bearer ${token}`);
      return handler(new Request(url, { ...init, headers }));
    },
  });
const dana = clientFor('token-of-dana');
const olga = clientFor('token-of-olga');
// #endregion

// #region release
const [newest] = await dana.revisions();
// A draft holds all policies, so start from the newest ones.
const draft = await dana.createDraft(
  { ...newest?.content, 'app.home': { assign: 'modern' } },
  newest?.contentRevision ?? 0, // Refused if somebody published in the meantime.
);

await olga.approve(draft.id, draft.digest, 'Looks right');
const { revision } = await olga.publish(
  draft.id,
  newest?.revision ?? 0,
  'New home page',
  draft.digest,
);
console.log(revision.revision); // 1
// #endregion
assert.equal(revision.revision, 1);
assert.equal((await olga.config()).revision, 1);

// #region errors
try {
  await dana.emergency({ feature: 'app.home', killed: true, reason: 'Broken layout' });
} catch (error) {
  // Anything else means that no answer arrived. The change may still have been made.
  if (!(error instanceof AdminError)) throw error;
  console.log(error.status, error.code, error.issues); // 403 denied []
}
// #endregion
await assert.rejects(
  dana.emergency({ feature: 'app.home', killed: true, reason: 'Broken layout' }),
  (error) => error instanceof AdminError && error.status === 403 && error.code === 'denied',
);

// #region console
// Leaves out buttons that the server would refuse. It protects nothing.
const may = (user: string) => (permission: Permission) =>
  (roles[user] ?? []).some((role) => rolePermissions[role].includes(permission));
const canOfOlga = may('olga');

export function FeaturesPage() {
  return <FeatureConsole client={olga} can={canOfOlga} />;
}
// #endregion

// #region render
// On a server the console renders its frame only. It loads its data in the browser.
const html = renderToString(<FeaturesPage />);
// #endregion
assert.match(html.replaceAll('<!-- -->', ''), /<h2>Features of shop, production<\/h2>/);
assert.match(html, /Loading\./);
