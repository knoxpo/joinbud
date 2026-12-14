import { expect, test } from 'bun:test';
import { createInjector, onDispose, service, token } from '@joinbud/di';
import {
  createMemoryLocation,
  createNavigation,
  createRouteMatcher,
  defineRoutes,
  type RouteTransfer,
  readRouteTransfer,
} from './index';
import { handleRouteData, prepareRouteDocument, type RouteServerOptions } from './server';

const user = token<string>('authenticated request user');
function fixture() {
  const log: string[] = [];
  const record = service(
    () => {
      onDispose(() => {
        log.push('closed');
      });
      return 'ready';
    },
    { name: 'record', providedIn: null },
  );
  const tree = defineRoutes([
    {
      id: 'document',
      path: 'd/:id',
      providers: [record],
      canActivate: [(ctx) => ctx.injector.get(user) !== 'guest'],
      resolve: {
        title: async (ctx) => {
          const who = ctx.injector.get(user);
          ctx.injector.get(record);
          await Promise.resolve();
          log.push(`loaded:${who}`);
          return `${who}:${ctx.route.params.id}`;
        },
        internal: () => 'server-only-value',
      },
    },
    { id: 'redirect', path: 'old', canActivate: [() => ({ redirectTo: '/d/new' })] },
    {
      id: 'privateClient',
      path: 'client',
      entryEnvironment: 'client',
      canActivate: [
        () => {
          throw new Error('browser-only guard reached the server');
        },
      ],
    },
  ]);
  const matcher = createRouteMatcher(tree, { rootId: 'test' });
  const options: RouteServerOptions = {
    generation: 'abc',
    providers: (req) => [{ provide: user, useValue: req.headers.get('x-fixture-user') ?? 'guest' }],
    selectData: (row) => ({ title: String(row.data.title ?? '') }),
  };
  const document = (who: string, id = 'd/1', signal?: AbortSignal) =>
    prepareRouteDocument(
      new Request(`http://fixture.test/${id}`, { headers: { 'x-fixture-user': who }, signal }),
      matcher,
      options,
    );
  const data = (who: string, overrides: Record<string, unknown>, signal?: AbortSignal) =>
    handleRouteData(
      new Request('http://fixture.test/route-data', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-fixture-user': who },
        body: JSON.stringify(overrides),
        signal,
      }),
      matcher,
      options,
    );
  return { matcher, options, log, document, data };
}
test('request roots remain isolated through interleaved document loads and release on abort/close', async () => {
  const { document, log } = fixture(),
    abort = new AbortController();
  const [a, b] = await Promise.all([document('A', 'd/1', abort.signal), document('B')]);
  if (a instanceof Response || b instanceof Response)
    throw new Error('Expected renderable documents');
  expect(a.snapshot.plan.href).toBe('/d/1');
  expect(a.transfer.routes[0].data).toEqual({ title: 'A:1' });
  expect(b.transfer.routes[0].data).toEqual({ title: 'B:1' });
  expect(JSON.stringify(a.transfer)).not.toContain('server-only-value');
  expect(log.filter((s) => s === 'closed')).toEqual([]);
  abort.abort();
  expect(log.filter((s) => s === 'closed')).toHaveLength(1);
  a.close();
  b.close();
  b.close();
  expect(log.filter((s) => s === 'closed')).toHaveLength(2);
});
test('data requests authorize independently, compare plans before data and return explicit redirects', async () => {
  const { document, data, log } = fixture();
  const a = await document('A');
  if (a instanceof Response) throw new Error('Expected initial page');
  const request = {
    protocol: 1,
    rootId: 'test',
    generation: 'abc',
    href: '/d/1',
    instanceKeys: a.transfer.routes.map((x) => x.instanceKey),
  };
  a.close();
  expect((await data('guest', request)).status).toBe(403);
  expect((await data('A', { ...request, instanceKeys: ['wrong'] })).status).toBe(409);
  expect((await data('A', { ...request, rootId: 'other' })).status).toBe(409);
  expect((await data('A', { ...request, generation: 'old' })).status).toBe(409);
  expect(log.filter((s) => s.startsWith('loaded:'))).toHaveLength(1);
  const b = await data('B', request);
  expect(b.status).toBe(200);
  expect(b.headers.get('cache-control')).toContain('no-store');
  const body = await b.json();
  expect(body.status).toBe('data');
  expect(body.transfer.routes[0].data).toEqual({ title: 'B:1' });
  const redirect = await document('A', 'old');
  if (!(redirect instanceof Response)) throw new Error('Expected redirect response');
  expect(redirect.status).toBe(307);
  expect(redirect.headers.get('location')).toBe('/d/new');
  expect(await (await data('A', { ...request, href: '/old' })).json()).toEqual({
    status: 'redirect',
    href: '/d/new',
  });
  const client = await document('A', 'client');
  if (!(client instanceof Response)) throw new Error('Expected configuration error');
  expect(client.status).toBe(500);
  expect(await client.json()).toEqual({ error: 'client-entry-requires-boundary' });
});
test('hydration verifies saved generation, root, url and recognition and reuses transferred data once', async () => {
  const { document } = fixture();
  const result = await document('A');
  if (result instanceof Response) throw new Error('Expected document');
  const transfer: RouteTransfer = readRouteTransfer(JSON.parse(JSON.stringify(result.transfer)));
  result.close();
  let browserResolutions = 0;
  let browserEntry = 0;
  const browserMatcher = createRouteMatcher(
    defineRoutes([
      {
        id: 'document',
        path: 'd/:id',
        canActivate: [
          () => {
            browserEntry++;
            return true;
          },
        ],
        resolve: {
          title: () => {
            browserResolutions++;
            return 'fresh';
          },
        },
      },
    ]),
    { rootId: 'test' },
  );
  const root = createInjector();
  const nav = createNavigation(browserMatcher, { injector: root });
  expect((await nav.hydrate(transfer, 'stale', '/d/1')).status).toBe('route-match-conflict');
  expect((await nav.hydrate(transfer, 'abc', '/d/2')).status).toBe('route-match-conflict');
  expect((await nav.hydrate({ ...transfer, rootId: 'wrong' }, 'abc', '/d/1')).status).toBe(
    'route-match-conflict',
  );
  expect(
    (
      await nav.hydrate(
        { ...transfer, routes: [{ instanceKey: 'wrong', data: {} }] },
        'abc',
        '/d/1',
      )
    ).status,
  ).toBe('route-match-conflict');
  expect(nav.current()).toBeUndefined();
  const hydrated = await nav.hydrate(transfer, 'abc', '/d/1#browser-only');
  if (hydrated.status !== 'committed') throw new Error('Expected hydrated snapshot');
  expect(hydrated.snapshot.plan.href).toBe('/d/1#browser-only');
  expect([...hydrated.snapshot.routes.values()][0].data).toEqual(transfer.routes[0].data);
  expect(browserResolutions).toBe(0);
  expect(browserEntry).toBe(0);
  await expect(nav.hydrate(transfer, 'abc', '/d/1')).rejects.toThrow('hydrate-only-initial');
  await nav.navigate('/d/2');
  expect(browserResolutions).toBe(1);
  expect(browserEntry).toBe(1);
  nav.dispose();
  root.dispose();
});
test('transfer validator rejects unsupported values, unsafe keys and oversized request bodies', async () => {
  const { document, data } = fixture();
  const ready = await document('A');
  if (ready instanceof Response) throw new Error('Expected initial page');
  const payload = ready.transfer;
  ready.close();
  expect(() =>
    readRouteTransfer({ ...payload, routes: [{ instanceKey: 'x', data: { n: 1n } }] }),
  ).toThrow('invalid-transfer');
  expect(() =>
    readRouteTransfer({
      ...payload,
      routes: [{ instanceKey: 'x', data: JSON.parse('{"__proto__":{"value":1}}') }],
    }),
  ).toThrow('invalid-transfer-key');
  expect(() => readRouteTransfer({ ...payload, href: '/d/1#hash' })).toThrow(
    'invalid-transfer-url',
  );
  expect((await data('A', { long: 'a'.repeat(70000) })).status).toBe(413);
});

test('a stale transfer from a custom data loader preserves the current route and browser entry', async () => {
  const matcher = createRouteMatcher(defineRoutes([{ id: 'doc', path: 'd/:id' }]), {
    rootId: 'reports',
  });
  const root = createInjector();
  const history = createMemoryLocation('/d/1');
  let generation = 'current';
  const nav = createNavigation(matcher, {
    injector: root,
    location: history,
    generation: 'current',
    async loadData(plan) {
      return {
        status: 'data',
        transfer: {
          protocol: 1,
          generation,
          rootId: plan.rootId,
          href: plan.href,
          routes: plan.matches.map((m) => ({ instanceKey: m.instanceKey, data: { generation } })),
        },
      };
    },
  });
  try {
    expect((await nav.navigate('/d/1')).status).toBe('committed');
    const first = nav.current(),
      entry = history.current();
    generation = 'previous';
    expect((await nav.navigate('/d/2')).status).toBe('route-match-conflict');
    expect(nav.current()).toBe(first);
    expect(history.current()).toEqual(entry);
    generation = 'current';
    expect((await nav.navigate('/d/2')).status).toBe('committed');
  } finally {
    nav.dispose();
    root.dispose();
  }
});

test('cross-origin browser data requests stop before providers or resolution', async () => {
  const { matcher, options, log } = fixture();
  for (const headers of [
    { origin: 'https://other.test' },
    { origin: 'null' },
    { 'sec-fetch-site': 'cross-site' },
  ]) {
    const response = await handleRouteData(
      new Request('https://fixture.test/data', {
        method: 'POST',
        headers: new Headers(Object.entries(headers)),
        body: '{}',
      }),
      matcher,
      {
        ...options,
        providers() {
          throw Error('untrusted request reached provider');
        },
      },
    );
    expect(response.status).toBe(403);
  }
  expect(log).toEqual([]);
});
