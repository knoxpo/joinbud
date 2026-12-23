/** Run feature flags on your own server: from a file, over an endpoint, to a control plane on SQLite. */

import { Database } from 'bun:sqlite';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { configured, createFeatures, defineFeatures, type FeatureConfig } from '@joinbud/gate';
import { type ConfigurationProvider, connect, httpProvider } from '@joinbud/gate/providers';
import { clientConfig } from '@joinbud/gate-server';
import {
  type ControlPlane,
  type ControlScope,
  type ControlStore,
  createControlPlane,
} from '@joinbud/gate-server/control';
import { createFeaturesHandler } from '@joinbud/gate-server/handler';
import { authorizeByRole, type Role } from '@joinbud/gate-server/roles';
import { checkControlStore } from '@joinbud/gate-server/testing';

// #region definitions
// In a module that the server and the browser import.
const definitions = defineFeatures({
  'checkout.express': {
    kind: 'boolean',
    default: false,
    safeDefault: false,
    visibility: 'client-resolved', // browsers may see its policy
  },
  'billing.newLedger': { kind: 'boolean', default: false, safeDefault: false },
});

const startFeatures = (config?: FeatureConfig) =>
  createFeatures({
    definitions,
    project: configured('shop'),
    environment: 'production',
    config,
  });
// #endregion

const directory = mkdtempSync(join(tmpdir(), 'gate-self-hosting-'));
// The files below are relative to the server's directory.
process.chdir(directory);
await Bun.write(
  'features.production.json',
  JSON.stringify({
    schemaVersion: 1,
    revision: 1,
    project: 'shop',
    environment: 'production',
    manifestId: 'default',
    features: { 'checkout.express': { assign: true }, 'billing.newLedger': { assign: true } },
  }),
);

// #region file
// Step 1: a file in the repository. A change is a commit and a deployment.
const configFile = 'features.production.json';
const fromFile: FeatureConfig = await Bun.file(configFile).json();
const features = startFeatures(fromFile);
// #endregion
assert.equal(
  features.scope({ environment: 'production', nowMs: 0 }).isEnabled('billing.newLedger'),
  true,
);

// #region endpoint
// Step 2: the same file behind an address. Browsers get the public part.
async function featuresJson(request: Request): Promise<Response> {
  const config: FeatureConfig = await Bun.file(configFile).json();
  const body = JSON.stringify(clientConfig(definitions, config));
  // From the content, because new definitions can change the public part of the same revision.
  const etag = `"${Bun.hash(body).toString(36)}"`;
  const headers = {
    etag,
    'cache-control': 'public, max-age=15',
    'content-type': 'application/json',
  };
  if (request.headers.get('if-none-match') === etag)
    return new Response(null, { status: 304, headers });
  return new Response(body, { headers });
}
// #endregion

const files = Bun.serve({ port: 0, fetch: featuresJson });
// The page of the browser.
Object.assign(globalThis, { location: files.url });

// #region client
const browser = startFeatures();
const connection = connect(
  browser,
  httpProvider({
    url: new URL('/features.json', location.origin).href,
    fetch: (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(10_000) }),
  }),
  { pollMs: 60_000 },
);
await connection.settled;
// #endregion
assert.equal(connection.status.revision, 1);
assert.deepEqual(browser.config?.features, { 'checkout.express': { assign: true } });
assert.equal((await connection.refresh()).state, 'ready'); // answered with 304
await connection.close();
await files.stop(true);

// #region store
// Step 3: a control plane. This store keeps it in SQLite.
function sqliteControlStore(db: Database): ControlStore {
  db.run('pragma journal_mode = wal');
  db.run('pragma synchronous = full'); // a commit that was answered survives a power failure
  db.run('pragma busy_timeout = 5000'); // wait for another process instead of failing
  db.run(`create table if not exists gate_audit (
    scope text, seq integer, body text not null, primary key (scope, seq)) strict`);
  db.run(`create table if not exists gate_revisions (
    scope text, revision integer, body text not null, primary key (scope, revision)) strict`);
  db.run(`create table if not exists gate_drafts (
    scope text, id text, status text not null, body text not null, primary key (scope, id)) strict`);
  db.run(`create table if not exists gate_reports (
    scope text, client text, at_ms integer not null, body text not null,
    primary key (scope, client)) strict`);

  // JSON keeps the parts of a scope apart, whatever characters they contain.
  const key = ({ project, environment, tenantId }: ControlScope) =>
    JSON.stringify([project, environment, tenantId ?? null]);
  const all = (sql: string, ...values: (string | number)[]) =>
    db
      .query<{ body: string }, (string | number)[]>(sql)
      .all(...values)
      .map(({ body }) => JSON.parse(body));

  const commit = db.transaction((scope: string, parts: Parameters<ControlStore['commit']>[1]) => {
    const last = db
      .query<{ seq: number | null }, [string]>(
        'select max(seq) as seq from gate_audit where scope = ?',
      )
      .get(scope);
    const { audit, revision, draft } = parts;
    if (audit.seq !== (last?.seq ?? 0) + 1) return false;
    db.query('insert into gate_audit values (?, ?, ?)').run(
      scope,
      audit.seq,
      JSON.stringify(audit),
    );
    if (revision)
      db.query('insert into gate_revisions values (?, ?, ?)').run(
        scope,
        revision.revision,
        JSON.stringify(revision),
      );
    if (draft)
      db.query('insert or replace into gate_drafts values (?, ?, ?, ?)').run(
        scope,
        draft.id,
        draft.status,
        JSON.stringify(draft),
      );
    return true;
  });

  return {
    last: async (scope) =>
      all('select body from gate_audit where scope = ? order by seq desc limit 1', key(scope))[0],
    audit: async (scope, seq, limit) =>
      all(
        'select body from gate_audit where scope = ? and seq > ? order by seq limit ?',
        key(scope),
        seq,
        limit,
      ),
    revision: async (scope, revision = Number.MAX_SAFE_INTEGER) =>
      all(
        revision === Number.MAX_SAFE_INTEGER
          ? 'select body from gate_revisions where scope = ? and revision <= ? order by revision desc limit 1'
          : 'select body from gate_revisions where scope = ? and revision = ?',
        key(scope),
        revision,
      )[0],
    revisions: async (scope, before, limit) =>
      all(
        'select body from gate_revisions where scope = ? and revision < ? order by revision desc limit ?',
        key(scope),
        before,
        limit,
      ),
    draft: async (scope, id) =>
      all('select body from gate_drafts where scope = ? and id = ?', key(scope), id)[0],
    drafts: async (scope) =>
      all(`select body from gate_drafts where scope = ? and status = 'open'`, key(scope)),
    // `immediate` takes the write lock first, so no other process can commit in between.
    commit: async (scope, parts) => commit.immediate(key(scope), parts),
    async report(scope, report) {
      db.query('insert or replace into gate_reports values (?, ?, ?, ?)').run(
        key(scope),
        report.client,
        report.atMs,
        JSON.stringify(report),
      );
    },
    reports: async (scope, sinceMs) =>
      all('select body from gate_reports where scope = ? and at_ms >= ?', key(scope), sinceMs),
  };
}
// #endregion

// #region check-store
// In the tests of the store. It throws when the store misbehaves.
await checkControlStore(() => sqliteControlStore(new Database(':memory:')));
// #endregion

// #region control
const databaseFile = 'features.sqlite';
const db = new Database(databaseFile);
const store = sqliteControlStore(db);
const production: ControlScope = { project: 'shop', environment: 'production' };

// Stand for the tables of your own sign-in.
db.run('create table if not exists sessions (id text primary key, user text, expires_ms integer)');
db.run('create table if not exists staff (user text, role text, primary key (user, role))');

const staff = authorizeByRole(({ id }) =>
  db
    .query<{ role: Role }, [string]>('select role from staff where user = ?')
    .all(id)
    .map(({ role }) => role),
);
const control = createControlPlane({
  store,
  manifest: ({ project, environment }) =>
    project === 'shop' && environment === 'production' ? definitions : undefined,
  authorize(principal, permission, scope) {
    if (scope.project !== 'shop' || scope.environment !== 'production' || scope.tenantId)
      return false;
    // The public part of the configuration is for everyone.
    return permission === 'client' || staff(principal, permission, scope);
  },
  onDenied: ({ id }, permission) => console.warn(`${id} was denied "${permission}"`),
});
// #endregion

// #region sign-in
function createServer(site: () => string) {
  const answer = createFeaturesHandler({
    control,
    basePath: '/api',
    authenticate(request) {
      // Browsers without a session read the public configuration, and nothing else.
      if (request.method === 'GET' && request.url.endsWith('/client-config'))
        return { id: 'visitor' };
      if (request.method !== 'GET' && request.headers.get('origin') !== site()) return null;
      const id = /(?:^|; )session=([\w-]+)/.exec(request.headers.get('cookie') ?? '')?.[1];
      const session = db
        .query<{ user: string }, [string, number]>(
          'select user from sessions where id = ? and expires_ms > ?',
        )
        .get(id ?? '', Date.now());
      return session && { id: session.user };
    },
    onError: (error) => console.error('Control plane failed', error),
  });
  return Bun.serve({
    port: 0, // any free port, for this example
    fetch: (request) =>
      new URL(request.url).pathname.startsWith('/api/projects/')
        ? answer(request)
        : new Response('Not found', { status: 404 }),
  });
}
const server = createServer(() => server.url.origin);
// #endregion

db.run(`insert into sessions values
  ('s-dana', 'dana', 8640000000000000), ('s-olga', 'olga', 8640000000000000), ('s-old', 'olga', 1)`);
db.run(`insert into staff values ('dana', 'developer'), ('olga', 'reviewer'),
  ('olga', 'release-operator'), ('olga', 'emergency-operator')`);
const base = `${server.url.origin}/api/projects/shop/environments/production`;
const call = (session: string, method: string, path: string, body?: object) =>
  fetch(`${base}/${path}`, {
    method,
    headers: {
      cookie: `session=${session}`,
      origin: server.url.origin,
      'content-type': 'application/json',
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

// #region move
// Step 3 begins with what the file says today, reviewed like any other change.
const [dana, olga] = [{ id: 'dana' }, { id: 'olga' }];
const draft = await control.createDraft(dana, production, fromFile.features);
await control.approve(olga, production, draft.id, draft.digest);
await control.publish(olga, production, draft.id, 0, 'Move from the file', draft.digest);
// #endregion
assert.equal((await call('s-old', 'GET', 'config')).status, 401);
assert.equal((await call('s-dana', 'GET', 'config')).status, 200);
assert.equal((await fetch(`${base}/config`)).status, 401);
const visible = await (await fetch(`${base}/client-config`)).json();
assert.deepEqual(visible.features, { 'checkout.express': { assign: true } });

// #region process
/** Every server process follows the database itself, without going through HTTP. */
const databaseProvider = (from: ControlStore): ConfigurationProvider => ({
  async load() {
    const newest = await from.revision(production);
    if (!newest) throw new Error('Nothing is published yet');
    return newest.config;
  },
});

const local = startFeatures();
const following = connect(local, databaseProvider(store), { pollMs: 5_000 });
await following.settled; // before the process accepts requests
if (!local.config) throw new Error('No feature configuration');
// #endregion

// A second process: its own connection to the same file, and its own control plane.
const secondDb = new Database(databaseFile);
const secondStore = sqliteControlStore(secondDb);
const second = startFeatures();
const secondFollowing = connect(second, databaseProvider(secondStore));
await secondFollowing.settled;
assert.equal(second.config?.revision, 1);
const isOn = (engine: typeof local) =>
  engine.scope({ environment: 'production', nowMs: Date.now() }).isEnabled('checkout.express');
assert.deepEqual([isOn(local), isOn(second)], [true, true]);

// #region kill
await control.emergency(olga, production, {
  feature: 'checkout.express',
  killed: true,
  reason: 'Payments fail',
});
await following.refresh(); // this process need not wait for its next poll
// #endregion
assert.deepEqual([isOn(local), isOn(second)], [false, true]);
await secondFollowing.refresh();
assert.equal(isOn(second), false);

// #region jobs
// One timer in any process, or in all of them: a draft is still published only once.
const timer = setInterval(async () => {
  try {
    await control.runDue(production);
  } catch (error) {
    console.error('Scheduled publication failed', error);
  }
}, 60_000);
// #endregion
clearInterval(timer);
const later = await control.createDraft(dana, production, {});
await control.approve(olga, production, later.id, later.digest);
await control.schedule(olga, production, later.id, Date.now(), 'Planned');
const due = await Promise.all([control.runDue(production), control.runDue(production)]);
assert.equal(due.flat().length, 1);

// #region backup
/** A consistent copy, while the application keeps running. */
async function backUp(target: string) {
  const audit = await control.verifyAudit(olga, production);
  if (!audit.ok) throw new Error(`The audit log is broken at entry ${audit.seq}`);
  db.query('vacuum into ?').run(target);
  return audit; // Keep `length` and `hash` where database administrators cannot write.
}
// #endregion

const copyFile = join(directory, 'backup.sqlite');
const kept = await backUp(copyFile);
// Published after the backup, and seen by clients.
await control.emergency(olga, production, {
  feature: 'checkout.express',
  killed: false,
  reason: 'Payments work',
});
await control.rollback(olga, production, 1, 4, 'Return to the file');
await following.refresh();
const highest = local.config?.revision ?? 0;
assert.equal(highest, 5);

// The disk is lost, and the backup takes its place.
const restoredDb = new Database(copyFile);
const restoredStore = sqliteControlStore(restoredDb);
const restored = createControlPlane({
  store: restoredStore,
  manifest: () => definitions,
  authorize: () => true,
});
assert.deepEqual(await restored.verifyAudit(olga, production), kept);
const engineBefore = local.config;
const afterRestore = connect(local, databaseProvider(restoredStore));
await afterRestore.settled;
assert.equal(local.config, engineBefore); // still revision 5, although the store has 3

// #region restore
/** Publish the newest content again until its revision is larger than any that clients have. */
async function passRevision(control: ControlPlane, highestSeen: number) {
  let { revision } = await control.revision(olga, production);
  while (revision <= highestSeen) {
    const next = await control.rollback(olga, production, revision, revision, 'After a restore');
    revision = next.revision.revision;
  }
}
// #endregion
await passRevision(restored, highest);
await afterRestore.refresh();
assert.equal(local.config?.revision, 6);
assert.equal(isOn(local), false); // the kill switch in the backup is back in effect

await Promise.all([following.close(), secondFollowing.close(), afterRestore.close()]);
await server.stop(true);
for (const open of [db, secondDb, restoredDb]) open.close();
rmSync(directory, { recursive: true });
