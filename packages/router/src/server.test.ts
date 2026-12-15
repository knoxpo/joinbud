import { expect, test } from 'bun:test';
import { createInjector, inject, onDispose, service, token } from '@joinbud/di';
import {
  createMemoryLocation,
  createNavigation,
  createRouteDataLoader,
  createRouteMatcher,
  defineRoutes,
  RouteError,
  type RouteTransfer,
  readRouteTransfer,
  serializeRouteTransfer,
  serializeRouteUrl,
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
  // A hydrated frame holds only transferred data, so the first client navigation resolves it
  // even when ROUTE-21 would otherwise keep a retained route (here: an undeclared query key).
  await nav.navigate('/d/1?utm=x');
  expect(browserResolutions).toBe(1);
  expect(browserEntry).toBe(1);
  await nav.navigate('/d/1?utm=y');
  expect(browserResolutions).toBe(1);
  await nav.navigate('/d/2');
  expect(browserResolutions).toBe(2);
  expect(browserEntry).toBe(2);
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

test('A-59: a resolver not-found is 404 and an outlet-scoped wildcard does not capture a primary miss', async () => {
  const matcher = createRouteMatcher(
    defineRoutes([
      { id: 'home', path: '' },
      {
        id: 'record',
        path: 'r/:id',
        resolve: {
          row: (ctx) => {
            if (ctx.route.params.id === 'gone') throw new RouteError('record-not-found');
            return ctx.route.params.id;
          },
        },
      },
      { id: 'inspector.missing', path: '**', outlet: 'inspector' },
    ]),
    { rootId: 'nf' },
  );
  const options: RouteServerOptions = { generation: 'g' };
  const get = (href: string) =>
    prepareRouteDocument(new Request(`http://fixture.test${href}`), matcher, options);
  const missing = await get('/r/gone');
  if (!(missing instanceof Response)) throw new Error('Expected not-found response');
  expect(missing.status).toBe(404);
  expect(await missing.json()).toEqual({ error: 'not-found' });
  const gone = await matcher.recognize('/r/gone');
  const data = await handleRouteData(
    new Request('http://fixture.test/route-data', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        protocol: 1,
        generation: 'g',
        rootId: 'nf',
        href: '/r/gone',
        instanceKeys: gone.matches.map((m) => m.instanceKey),
      }),
    }),
    matcher,
    options,
  );
  expect(data.status).toBe(404);
  const primaryMiss = await get('/nowhere');
  if (!(primaryMiss instanceof Response)) throw new Error('Expected unmatched primary');
  expect(primaryMiss.status).toBe(404);
  const outletMiss = serializeRouteUrl({
    primary: [],
    queryPairs: [],
    outlets: [[[], 'inspector', ['nowhere']]],
    fragment: null,
  });
  const captured = await get(outletMiss);
  if (captured instanceof Response) throw new Error('Expected the outlet wildcard to match');
  expect([...captured.snapshot.routes.values()].map((f) => f.match.route.id)).toEqual([
    'home',
    'inspector.missing',
  ]);
  captured.close();
});

test('A-70: a streamed document with a late failure and an aborted body reports once and closes once', async () => {
  const { matcher, options, log } = fixture();
  const abort = new AbortController();
  const prepared = await prepareRouteDocument(
    new Request('http://fixture.test/d/1', {
      headers: { 'x-fixture-user': 'A' },
      signal: abort.signal,
    }),
    matcher,
    options,
  );
  if (prepared instanceof Response) throw new Error('Expected document');
  const reported: unknown[] = [];
  let lateReject: (error: unknown) => void = () => {};
  const late = new Promise<string>((_, rejectLate) => {
    lateReject = rejectLate;
  });
  const encoder = new TextEncoder();
  // Host policy under test: the status and shell flush first, a later failure is reported and
  // errors the stream, and every terminal path calls the idempotent close().
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      controller.enqueue(encoder.encode('<!doctype html><h1>shell</h1>'));
      try {
        controller.enqueue(encoder.encode(await late));
        controller.close();
      } catch (error) {
        reported.push(error);
        controller.error(error);
      } finally {
        prepared.close();
      }
    },
    cancel() {
      prepared.close();
    },
  });
  const response = new Response(body, { status: 200 });
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Expected body');
  expect(new TextDecoder().decode((await reader.read()).value)).toContain('shell');
  // Constructing and flushing the Response is not completion: the route scope remains open.
  expect(log.filter((s) => s === 'closed')).toEqual([]);
  lateReject(new RouteError('record-not-found'));
  abort.abort();
  await expect(reader.read()).rejects.toThrow('record-not-found');
  await reader.cancel().catch(() => {});
  prepared.close();
  expect(response.status).toBe(200);
  expect(reported).toHaveLength(1);
  expect(log.filter((s) => s === 'closed')).toHaveLength(1);
});

test('A-71: a foreign Origin is refused and transport failure differs from cancellation', async () => {
  const { data, matcher, options, log } = fixture();
  const forged = await handleRouteData(
    new Request('http://fixture.test/route-data', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'http://attacker.test',
        'x-fixture-user': 'A',
      },
      body: JSON.stringify({
        protocol: 1,
        generation: 'abc',
        rootId: 'test',
        href: '/d/1',
        instanceKeys: [],
      }),
    }),
    matcher,
    options,
  );
  expect(forged.status).toBe(403);
  expect(await forged.json()).toEqual({ error: 'forbidden-origin' });
  expect(log.some((s) => s.startsWith('loaded:'))).toBe(false);
  const sameOrigin = await handleRouteData(
    new Request('http://fixture.test/route-data', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'http://fixture.test',
        'x-fixture-user': 'A',
      },
      body: JSON.stringify({
        protocol: 1,
        generation: 'abc',
        rootId: 'test',
        href: '/d/1',
        instanceKeys: ['wrong'],
      }),
    }),
    matcher,
    options,
  );
  expect(sameOrigin.status).toBe(409);
  expect((await data('A', { protocol: 1 })).status).toBe(400);

  const client = createRouteMatcher(defineRoutes([{ id: 'doc', path: 'd/:id' }]), {
    rootId: 'test',
  });
  const root = createInjector();
  let mode: 'offline' | 'http' | 'hang' = 'offline';
  const nav = createNavigation(client, {
    injector: root,
    generation: 'abc',
    loadData: createRouteDataLoader('http://fixture.test/route-data', 'abc', (_, init) => {
      if (mode === 'offline') return Promise.reject(new TypeError('Failed to fetch'));
      if (mode === 'http') return Promise.resolve(new Response('busy', { status: 503 }));
      return new Promise((_, fail) => {
        init.signal?.addEventListener('abort', () =>
          fail(new DOMException('aborted', 'AbortError')),
        );
      });
    }),
  });
  try {
    const offline = await nav.navigate('/d/1').catch((e: unknown) => e);
    expect(offline).toBeInstanceOf(RouteError);
    expect((offline as RouteError).code).toBe('request-failed');
    mode = 'http';
    const failed = await nav.navigate('/d/1').catch((e: unknown) => e);
    expect((failed as RouteError).code).toBe('request-failed');
    mode = 'hang';
    const abort = new AbortController();
    const pending = nav.navigate('/d/1', { abortSignal: abort.signal });
    await Promise.resolve();
    abort.abort();
    expect((await pending).status).toBe('cancelled');
    expect(nav.current()).toBeUndefined();
  } finally {
    nav.dispose();
    root.dispose();
  }
});

test('A-72: a newer deployment generation triggers one explicit recovery and keeps the dirty draft', async () => {
  let draftsDisposed = 0;
  const draft = service(
    () => {
      onDispose(() => {
        draftsDisposed++;
      });
      return { value: '' };
    },
    { name: 'draft', providedIn: null },
  );
  const routes = defineRoutes([
    {
      id: 'doc',
      path: 'd/:id',
      providers: [draft],
      resolve: {
        ready: (ctx) => {
          ctx.injector.get(draft);
          return true;
        },
      },
    },
  ]);
  const serverMatcher = createRouteMatcher(routes, { rootId: 'deploy' });
  // The document was rendered by v1; the data endpoint has since been redeployed as v2.
  const v1: RouteServerOptions = { generation: 'v1' };
  const v2: RouteServerOptions = { generation: 'v2' };
  const initial = await prepareRouteDocument(
    new Request('http://fixture.test/d/1'),
    serverMatcher,
    v1,
  );
  if (initial instanceof Response) throw new Error('Expected document');
  const transfer: unknown = JSON.parse(JSON.stringify(initial.transfer));
  initial.close();
  expect(draftsDisposed).toBe(1);
  draftsDisposed = 0;
  const clientMatcher = createRouteMatcher(
    defineRoutes([{ id: 'doc', path: 'd/:id', providers: [draft] }]),
    { rootId: 'deploy' },
  );
  let requests = 0;
  const recoveries: string[] = [];
  const root = createInjector();
  const history = createMemoryLocation('/d/1');
  const nav = createNavigation(clientMatcher, {
    injector: root,
    location: history,
    generation: 'v1',
    loadData: createRouteDataLoader(
      'http://fixture.test/route-data',
      'v1',
      (url, init) => {
        requests++;
        return handleRouteData(new Request(url, init), serverMatcher, v2);
      },
      { onStaleGeneration: () => recoveries.push(history.current().href) },
    ),
  });
  try {
    expect((await nav.hydrate(transfer, 'v1', '/d/1')).status).toBe('committed');
    const committed = nav.current();
    const frame = committed?.routes.values().next().value;
    if (!frame) throw new Error('Expected frame');
    const release = nav.retain(frame.match.instanceKey);
    const edited = frame.injector.get(draft);
    edited.value = 'unsaved edit';
    for (const href of ['/d/2', '/d/3', '/d/2']) {
      expect((await nav.navigate(href)).status).toBe('route-match-conflict');
      expect(nav.current()).toBe(committed);
    }
    expect(requests).toBe(3);
    // One explicit recovery notification; repeated attempts do not loop or reload.
    expect(recoveries).toEqual(['/d/1']);
    expect(history.current().href).toBe('/d/1');
    expect(frame.injector.get(draft)).toBe(edited);
    expect(edited.value).toBe('unsaved edit');
    expect(draftsDisposed).toBe(0);
    release();
  } finally {
    nav.dispose();
    root.dispose();
  }
  expect(draftsDisposed).toBe(1);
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

test('A-75: server responses and console carry no resolver, form-field or session value', async () => {
  // Scope: bodies and headers the framework writes. An application resolver may throw a message
  // that embeds request values; the server must answer by status code without echoing it.
  const SESSION = 'session-secret-4f1c';
  const FIELD = 'field-secret-9b2e';
  const RESOLVED = 'resolver-secret-c7d0';
  const session = token<string>('session id from a cookie');
  const matcher = createRouteMatcher(
    defineRoutes([
      {
        id: 'boom',
        path: 'boom/:id',
        resolve: {
          account: (ctx) => {
            throw new Error(`lookup ${ctx.injector.get(session)} ${RESOLVED} failed`);
          },
        },
      },
      {
        id: 'gone',
        path: 'gone',
        resolve: {
          row: (ctx) => {
            throw new RouteError('record-not-found', `${ctx.injector.get(session)} ${RESOLVED}`);
          },
        },
      },
      {
        id: 'leaky',
        path: 'leaky',
        // The codec's own error embeds the field; it stays a server-side cause.
        query: {
          email: {
            parse(values: readonly string[]) {
              if (values.length) throw new RangeError(`rejected ${values[0]}`);
              return '';
            },
            serialize: () => [],
          },
        },
        resolve: { account: (ctx) => ({ sid: ctx.injector.get(session), at: new Date() }) },
      },
      {
        id: 'denied',
        path: 'denied',
        canActivate: [(ctx) => ctx.injector.get(session) !== SESSION],
      },
    ]),
    { rootId: 'a75' },
  );
  const options: RouteServerOptions = {
    generation: 'g',
    providers: (request) => [
      {
        provide: session,
        useValue: /sid=([^;]+)/.exec(request.headers.get('cookie') ?? '')?.[1] ?? '',
      },
    ],
    // An application that selects a non-portable resolver value fails transfer validation.
    selectData: (frame) => frame.data as never,
  };
  const cookie = `sid=${SESSION}`;
  const get = (href: string) =>
    prepareRouteDocument(
      new Request(`http://fixture.test${href}`, { headers: { cookie } }),
      matcher,
      options,
    );
  const post = async (href: string, body?: string) => {
    const plan = await matcher.recognize(href).catch(() => undefined);
    return handleRouteData(
      new Request('http://fixture.test/route-data', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body:
          body ??
          JSON.stringify({
            protocol: 1,
            generation: 'g',
            rootId: 'a75',
            href,
            instanceKeys: plan?.matches.map((m) => m.instanceKey) ?? [],
            email: FIELD,
          }),
      }),
      matcher,
      options,
    );
  };
  const lines: string[] = [];
  const methods = ['error', 'warn', 'log', 'info', 'debug'] as const;
  const saved = methods.map((name) => console[name]);
  for (const name of methods)
    console[name] = (...args: unknown[]) => {
      lines.push(args.map(String).join(' '));
    };
  const seen: [number, string][] = [];
  try {
    for (const [request, status, body] of [
      [() => get('/boom/1'), 500, { error: 'request-failed' }],
      [() => get('/gone'), 404, { error: 'not-found' }],
      [() => get('/leaky'), 500, { error: 'request-failed' }],
      [() => get('/denied'), 403, { status: 'denied' }],
      // A form submitted by GET puts its field in an undeclared query key.
      [() => get(`/boom/1?email=${FIELD}`), 500, { error: 'request-failed' }],
      [() => post('/boom/1'), 500, { error: 'request-failed' }],
      [() => post('/gone'), 404, { error: 'not-found' }],
      [() => post('/leaky'), 500, { error: 'request-failed' }],
      [() => get(`/leaky?email=${FIELD}`), 400, { error: 'invalid-query' }],
      [() => post(`/leaky?email=${FIELD}`), 400, { error: 'invalid-query' }],
      [() => post('', `{"email":"${FIELD}",`), 400, { error: 'invalid-request' }],
    ] as const) {
      const response = await request();
      if (!(response instanceof Response)) throw new Error('Expected an error response');
      const text = await response.text();
      expect([response.status, JSON.parse(text)]).toEqual([status, body]);
      seen.push([response.status, `${text}\n${[...response.headers].join('\n')}`]);
    }
  } finally {
    methods.forEach((name, i) => {
      console[name] = saved[i];
    });
  }
  expect(seen).toHaveLength(11);
  for (const output of [...seen.map(([, text]) => text), ...lines])
    for (const secret of [SESSION, FIELD, RESOLVED]) expect(output).not.toContain(secret);
});

test('a synchronous resolver throw leaves no sibling rejection unhandled', async () => {
  const rejections: unknown[] = [];
  const onRejection = (reason: unknown) => rejections.push(reason);
  process.on('unhandledRejection', onRejection);
  const matcher = createRouteMatcher(
    defineRoutes([
      {
        id: 'pair',
        path: 'a/:id',
        resolve: {
          slow: (ctx) =>
            new Promise<number>((_, fail) =>
              ctx.abortSignal.addEventListener('abort', () => fail(new Error('aborted fetch'))),
            ),
          sync: () => {
            throw new Error('sync failure');
          },
        },
      },
    ]),
    { rootId: 'orphan' },
  );
  try {
    const response = await prepareRouteDocument(new Request('http://fixture.test/a/1'), matcher, {
      generation: 'g',
    });
    expect(response instanceof Response && response.status).toBe(500);
    await new Promise((resolve) => setTimeout(resolve, 5));
  } finally {
    process.off('unhandledRejection', onRejection);
  }
  expect(rejections).toEqual([]);
});

test('a throwing request cleanup reaches onError instead of the process', async () => {
  const cleanup = service(
    () => {
      onDispose(() => {
        throw new Error('cleanup failed');
      });
      return 1;
    },
    { name: 'cleanup', providedIn: null },
  );
  const matcher = createRouteMatcher(
    defineRoutes([
      { id: 'owned', path: 'b', providers: [cleanup], resolve: { value: () => inject(cleanup) } },
    ]),
    { rootId: 'cleanup' },
  );
  const errors: unknown[] = [];
  const prepared = await prepareRouteDocument(new Request('http://fixture.test/b'), matcher, {
    generation: 'g',
    onError: (error) => errors.push(error),
  });
  if (prepared instanceof Response) throw new Error(`Unexpected ${prepared.status}`);
  prepared.close();
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(errors.map(String)).toEqual(['Error: cleanup failed']);
});

test('HEAD prepares a document like GET', async () => {
  const matcher = createRouteMatcher(defineRoutes([{ id: 'home', path: '' }]), { rootId: 'head' });
  const prepared = await prepareRouteDocument(
    new Request('http://fixture.test/', { method: 'HEAD' }),
    matcher,
    { generation: 'g' },
  );
  if (prepared instanceof Response) throw new Error(`Unexpected ${prepared.status}`);
  prepared.close();
});

test('a serialized transfer cannot close its script element and round-trips', async () => {
  const matcher = createRouteMatcher(defineRoutes([{ id: 'ok', path: 'ok/:tail' }]), {
    rootId: 'escape',
  });
  const prepared = await prepareRouteDocument(
    new Request('http://fixture.test/ok/%3C%2Fscript%3E%E2%80%A8'),
    matcher,
    { generation: 'g' },
  );
  if (prepared instanceof Response) throw new Error(`Unexpected ${prepared.status}`);
  const text = serializeRouteTransfer(prepared.transfer);
  prepared.close();
  expect(JSON.stringify(prepared.transfer)).toContain('</script>');
  expect(text).not.toMatch(/[<>&\u2028\u2029]/);
  expect(readRouteTransfer(JSON.parse(text))).toEqual(prepared.transfer);
});

test('a configured public origin replaces the request URL origin for data requests', async () => {
  const { matcher, options } = fixture();
  const post = (origin: string) =>
    handleRouteData(
      // A TLS-terminating proxy: the host sees http and an internal name.
      new Request('http://internal:8080/route-data', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin, 'x-fixture-user': 'A' },
        body: JSON.stringify({
          protocol: 1,
          generation: 'abc',
          rootId: 'test',
          href: '/d/1',
          instanceKeys: ['wrong'],
        }),
      }),
      matcher,
      { ...options, origin: 'https://shop.example' },
    );
  expect((await post('https://shop.example')).status).not.toBe(403);
  expect((await post('http://internal:8080')).status).toBe(403);
});
