import { describe, expect, test } from 'bun:test';
import { defineFeatures } from '@joinbud/gate';
import { type ControlPlane, createControlPlane } from '@joinbud/gate-server/control';
import { createFeaturesHandler, routes } from '@joinbud/gate-server/handler';
import { memoryControlStore } from '@joinbud/gate-server/memory';
import { type AdminClient, AdminError, createAdminClient } from './index.ts';

const scope = { project: 'shop', environment: 'production' };
const baseUrl = 'https://admin.example/api';

/** A client whose requests go to the real handler, which offers the given control plane. */
function wire(control: ControlPlane, at: typeof scope & { tenantId?: string } = scope) {
  const handler = createFeaturesHandler({
    control,
    authenticate: (request) => ({ id: request.headers.get('x-user') ?? 'ann' }),
    basePath: '/api',
  });
  const sent: string[] = [];
  const as = (user: string) =>
    createAdminClient({
      baseUrl,
      scope: at,
      fetch: (url, init) => {
        sent.push(`${init.method} ${url}`);
        const headers = { ...(init.headers as Record<string, string>), 'x-user': user };
        return handler(new Request(url, { ...init, headers }));
      },
    });
  return { as, sent };
}

/** Records which method was called, and with what. */
function recorder() {
  const calls: unknown[] = [];
  const control = new Proxy({} as ControlPlane, {
    get:
      (_, method) =>
      async (_by: unknown, at: unknown, ...args: unknown[]) => {
        calls.push([method, at, ...args]);
        // Shaped like a revision, which two routes look into.
        return { revision: 7, method, config: { revision: 7, method } };
      },
  });
  return { calls, ...wire(control) };
}

const context = { environment: 'production', nowMs: 5 };
const kill = { feature: 'chat', killed: true, reason: 'broken', untilMs: 9 };
const report = { client: 'c', state: 'ready', revision: 3 } as const;
const features = { chat: { assign: true } };
const about = { title: 'Chat' };
const segments = { beta: { identity: 'subjectId', members: ['u1'] } } as const;

type Row = [
  (client: AdminClient) => Promise<unknown>,
  keyof ControlPlane,
  ...(string | number | object)[],
];
/** Needs encoding, so that a method that leaves it out does not match its route. */
const id = 'a/b?c';
/** For each route: a call of the client, and what the control plane must receive. */
const table: Record<string, Row> = {
  'GET manifest': [(c) => c.manifest(), 'manifest'],
  'GET config': [(c) => c.config(), 'revision'],
  'GET client-config': [(c) => c.clientConfig(), 'client'],
  'GET revisions': [(c) => c.revisions(4), 'revisions', 4],
  'GET revisions/:id': [(c) => c.revision(4), 'revision', 4],
  'GET audit': [(c) => c.audit(4), 'audit', 4],
  'GET audit/verification': [(c) => c.verifyAudit(), 'verifyAudit'],
  'GET propagation': [(c) => c.propagation(60), 'propagation', 60],
  'GET drafts': [(c) => c.drafts(), 'drafts'],
  'POST drafts': [
    (c) => c.createDraft(features, 3, about, segments),
    'createDraft',
    features,
    3,
    about,
    segments,
  ],
  'GET drafts/:id': [(c) => c.draft(id), 'draft', id],
  'PUT drafts/:id': [
    (c) => c.updateDraft(id, 'x', features, 3, about, segments),
    'updateDraft',
    id,
    'x',
    features,
    3,
    about,
    segments,
  ],
  'POST drafts/:id/validate': [(c) => c.validate(id), 'validate', id],
  'POST drafts/:id/simulate': [(c) => c.simulate(id, [context]), 'simulate', id, [context]],
  'POST drafts/:id/approve': [(c) => c.approve(id, 'x', 'ok'), 'approve', id, 'x', 'ok'],
  'POST drafts/:id/publish': [(c) => c.publish(id, 2, 'why', 'x'), 'publish', id, 2, 'why', 'x'],
  'POST drafts/:id/schedule': [(c) => c.schedule(id, 8, 'why', 'x'), 'schedule', id, 8, 'why', 'x'],
  'POST drafts/:id/archive': [(c) => c.archiveDraft(id), 'archiveDraft', id],
  'POST rollback': [(c) => c.rollback(1, 2, 'why'), 'rollback', 1, 2, 'why'],
  'POST emergency': [(c) => c.emergency(kill), 'emergency', kill],
  'POST reports': [(c) => c.report(report), 'report', report],
};

describe('every route has a method', () => {
  for (const route of Object.keys(routes))
    test(route, async () => {
      const row = table[route];
      if (!row) throw new Error(`No client method for ${route}`);
      const [call, method, ...args] = row;
      const { as, calls, sent } = recorder();
      const answer = await call(as('ann'));
      const received = (calls[0] as unknown[]).filter((value) => value !== undefined);
      expect(received).toEqual([method, scope, ...args]);
      expect(answer).toMatchObject({ revision: 7, method });
      expect(sent).toHaveLength(1);
      const [verb, url = ''] = sent[0]?.split(' ') ?? [];
      const path = new URL(url).pathname.split('/production/')[1];
      const general = path?.replace(/^(drafts|revisions)\/[^/]+/, '$1/:id');
      expect(`${verb} ${general}`).toBe(route);
    });
  test('and every method has a route', () => {
    const { scope: _scope, ...methods } = recorder().as('ann');
    const used = new Set(Object.values(table).map(([call]) => /c\.(\w+)/.exec(String(call))?.[1]));
    expect(Object.keys(methods).filter((name) => !used.has(name))).toEqual([]);
    expect(Object.keys(table).sort()).toEqual(Object.keys(routes).sort());
  });
  test('arguments that are left out are not sent', async () => {
    const { as, calls, sent } = recorder();
    const client = as('ann');
    await client.revisions();
    await client.schedule('d', undefined, 'cancel');
    expect(sent[0]).toEndWith('/revisions');
    expect(calls[1]).toEqual(['schedule', scope, 'd', undefined, 'cancel']);
  });
});

describe('addresses', () => {
  const odd = ['a/b', '../x', '%2e%2e', 'a b?c#d', 'ü', 'tenants', '__proto__', '\\', '...'];
  test('scope parts and identifiers arrive unchanged', async () => {
    for (const text of odd) {
      const { calls } = recorder();
      const control = new Proxy({} as ControlPlane, {
        get: () => async (_by: unknown, at: unknown, id: unknown) => {
          calls.push([at, id]);
          return {};
        },
      });
      const at = { project: text, environment: text, tenantId: text };
      const client = wire(control, at).as('ann');
      await client.draft(text);
      await client.validate(text);
      expect(calls).toEqual([
        [at, text],
        [at, text],
      ]);
    }
  });
  test('text that a URL would change is refused before anything is sent', async () => {
    for (const text of ['', '.', '..', '\ud800']) {
      for (const part of ['project', 'environment', 'tenantId'])
        expect(() => createAdminClient({ baseUrl, scope: { ...scope, [part]: text } })).toThrow(
          new AdminError(0, 'invalid-path'),
        );
      const { as, sent } = recorder();
      const client = as('ann');
      for (const action of [
        client.draft(text),
        client.updateDraft(text, 'x', features),
        client.validate(text),
        client.simulate(text, []),
        client.approve(text, 'x'),
        client.publish(text, 0, 'why'),
        client.schedule(text, undefined, 'why'),
        client.archiveDraft(text),
      ])
        expect(await action.catch(String)).toContain('invalid-path');
      expect(sent).toEqual([]);
    }
  });
  test('the scope of a client does not change with the object it was created from', () => {
    const at = { ...scope };
    const client = createAdminClient({ baseUrl, scope: at });
    at.environment = 'staging';
    expect(client.scope).toEqual(scope);
  });
  test('a slash at the end of the base address makes no difference', async () => {
    let address = '';
    const fetch = async (url: string) => {
      address = url;
      return Response.json({});
    };
    await createAdminClient({ baseUrl: '/api/', scope, fetch }).manifest();
    expect(address).toBe('/api/projects/shop/environments/production/manifest');
  });
});

describe('failures', () => {
  const answering = (body: string, status: number) => {
    let requests = 0;
    const client = createAdminClient({
      baseUrl,
      scope,
      fetch: async () => {
        requests++;
        return new Response(body, { status });
      },
    });
    return { client, requests: () => requests };
  };
  const failure = (action: Promise<unknown>) =>
    action.then(
      () => 'ok',
      ({ name, status, code, issues }: AdminError) => ({ name, status, code, issues }),
    );

  test('other answers than those of the control plane', async () => {
    for (const [body, status] of [
      ['<h1>Bad gateway</h1>', 502],
      ['<h1>Sign in</h1>', 200],
      ['', 500],
      ['null', 500],
      ['{"error":"no"}', 400],
    ] as const)
      expect(await failure(answering(body, status).client.drafts())).toEqual({
        name: 'AdminError',
        status,
        code: 'unexpected',
        issues: [],
      });
  });
  test('a change is sent once, whatever happens', async () => {
    const { client, requests } = answering('{"error":{"code":"conflict"}}', 409);
    expect(await failure(client.publish('d', 1, 'why'))).toMatchObject({ code: 'conflict' });
    expect(requests()).toBe(1);
    let tries = 0;
    const offline = createAdminClient({
      baseUrl,
      scope,
      fetch: async () => {
        tries++;
        throw new TypeError('offline');
      },
    });
    await expect(offline.emergency(kill)).rejects.toThrow(new TypeError('offline'));
    expect(tries).toBe(1);
  });

  test('refusals of a real control plane', async () => {
    const manifest = defineFeatures({
      chat: { kind: 'boolean', default: false, safeDefault: false },
    });
    const { as } = wire(
      createControlPlane({
        store: memoryControlStore(),
        authorize: ({ id }) => id !== 'eve',
        manifest: () => manifest,
      }),
    );
    const [ann, bob, eve] = [as('ann'), as('bob'), as('eve')];
    expect(await failure(eve.drafts())).toMatchObject({ status: 403, code: 'denied' });
    expect(await failure(ann.config())).toMatchObject({ status: 404, code: 'not-found' });
    expect(await failure(ann.createDraft({ chat: { assign: 3 } }))).toEqual({
      name: 'AdminError',
      status: 422,
      code: 'invalid',
      issues: [{ path: 'features.chat.assign', code: 'invalid-value' }],
    });
    const { id, digest } = await ann.createDraft(features);
    expect(await failure(ann.approve(id, digest))).toMatchObject({
      status: 403,
      code: 'own-draft',
    });
    expect(await failure(ann.publish(id, 0, 'why'))).toMatchObject({
      status: 409,
      code: 'approval-required',
    });
    await bob.approve(id, digest);
    expect((await ann.publish(id, 0, 'why')).revision.content).toEqual(features);
    expect(await failure(ann.publish(id, 0, 'why'))).toMatchObject({ code: 'conflict' });
    expect(await ann.report(report)).toBeUndefined();
    expect(await ann.propagation()).toMatchObject({ clients: 1 });
    expect(await ann.verifyAudit()).toMatchObject({ ok: true, length: 3 });
  });
});
