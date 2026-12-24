/** Connect a server and a browser to the JoinBud Gate server, with the address and the key from the environment. */
import assert from 'node:assert/strict';
import { configured, createFeatures, defineFeatures } from '@joinbud/gate';
import { connect, httpProvider } from '@joinbud/gate/providers';

// A stand-in for `joinbud gate serve`, with one published revision.
const published = {
  schemaVersion: 1,
  revision: 1,
  project: 'shop',
  environment: 'production',
  manifestId: 'default',
  features: { 'checkout.express': { assign: true } },
};
const asked: string[] = [];
const gate = Bun.serve({
  port: 0,
  fetch(request) {
    const { pathname } = new URL(request.url);
    asked.push(pathname);
    if (request.headers.get('authorization') !== 'Bearer test-key')
      return new Response(null, { status: 401 });
    return Response.json(published);
  },
});
process.env.GATE_URL = gate.url.origin;
process.env.GATE_ENVIRONMENT = 'production';
process.env.GATE_KEY = 'test-key';

// #region definitions
export const definitions = defineFeatures({
  'checkout.express': {
    kind: 'boolean',
    default: false,
    safeDefault: false,
    description: 'Payment in one step',
    visibility: 'client-resolved', // Browsers get its rules. The default is server-only
  },
});
// #endregion

// #region connect
function connectGate(options: {
  url: string;
  environment: string;
  key: string;
  document: 'config' | 'client-config';
}) {
  const { url, environment, key, document } = options;
  const features = createFeatures({ definitions, project: configured('shop'), environment });
  const connection = connect(
    features,
    httpProvider({
      url: `${url}/api/projects/shop/environments/${environment}/${document}`,
      fetch: (address, init) =>
        fetch(address, {
          headers: { ...init.headers, authorization: `Bearer ${key}` },
          signal: AbortSignal.timeout(5_000),
        }),
    }),
    { pollMs: 30_000 },
  );
  connection.subscribe(({ state, problem }) => {
    if (problem) console.warn('Gate:', state, problem.code);
  });
  return { features, connection };
}
// #endregion

// #region server
function setting(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name}`);
  return value;
}

const { features, connection } = connectGate({
  url: setting('GATE_URL'),
  environment: setting('GATE_ENVIRONMENT'),
  key: setting('GATE_KEY'),
  document: 'config',
});
await connection.settled; // Never rejects. Without an answer, features have their defaults
// #endregion

assert.equal(connection.status.state, 'ready');
assert.deepEqual(asked, ['/api/projects/shop/environments/production/config']);

// #region read
function offersExpress(user: { id: string }): boolean {
  const scope = features.scope(
    { environment: setting('GATE_ENVIRONMENT'), subjectId: user.id, nowMs: Date.now() },
    { pinned: true },
  );
  try {
    return scope.isEnabled('checkout.express');
  } finally {
    scope.dispose();
  }
}
// #endregion

assert.equal(offersExpress({ id: 'user-1' }), true);
await connection.close();

// A wrong key leaves the defaults in effect and says so in the status.
const refused = connectGate({
  url: setting('GATE_URL'),
  environment: 'production',
  key: 'wrong',
  document: 'client-config',
});
await refused.connection.settled;
assert.equal(refused.connection.status.problem?.code, 'transport');
await refused.connection.close();
await gate.stop(true);
