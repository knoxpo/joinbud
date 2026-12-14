import { expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import {
  createMemoryLocation,
  createRouteMatcher,
  defineRoutes,
  type OwnerTrail,
  parseRouteUrl,
  type QueryCodec,
  RouteError,
  type RouteUrl,
  serializeRouteUrl,
} from './index';
import { checkOutlet, resolveOwner } from './matcher';

interface Corpus {
  accepted: { case: string; input: string; expect: RouteUrl; canonical: string }[];
  rejected: {
    case: string;
    input: string;
    stage: string;
    reject: string;
    matchedOwners?: { trail: OwnerTrail; localOutlets: string[] }[];
  }[];
}
const corpus: Corpus = JSON.parse(
  await readFile(new URL('../../../tests/fixtures/router/url-cases.json', import.meta.url), 'utf8'),
);
for (const row of corpus.accepted)
  test(`URL: ${row.case}`, () => {
    const actual = parseRouteUrl(row.input);
    expect(actual).toEqual(row.expect);
    expect(serializeRouteUrl(actual)).toBe(row.canonical);
    expect(parseRouteUrl(row.canonical)).toEqual(actual);
  });
for (const row of corpus.rejected)
  test(`Reject: ${row.case}`, () => {
    let code: string | undefined;
    try {
      const url = parseRouteUrl(row.input);
      for (const [trail, name] of url.outlets) {
        const owner = resolveOwner(row.matchedOwners ?? [], trail);
        checkOutlet(owner?.localOutlets ?? [], name);
      }
    } catch (error) {
      if (!(error instanceof RouteError)) throw error;
      code = error.code;
    }
    expect(code).toBe(row.reject);
  });

const pagination: QueryCodec<number, number> = {
  parse(values) {
    if (!values.length) return 1;
    const n = Number(values[0]);
    if (values.length !== 1 || !Number.isSafeInteger(n) || n < 1) throw new RangeError('Page');
    return n;
  },
  serialize(n) {
    return n === 1 ? [] : [String(n)];
  },
};
function fixture() {
  const loads = { feature: 0, view: 0, unrelated: 0 };
  const feature = defineRoutes([
    {
      id: 'invoice.editor',
      path: ':invoiceId',
      query: { page: pagination },
      children: [
        {
          id: 'invoice.index',
          path: '',
          children: [
            { id: 'items', path: 'items' },
            { id: 'index.aside', path: '', outlet: 'inspector' },
          ],
        },
        {
          id: 'history',
          path: 'history',
          outlet: 'inspector',
          loadComponent: async () => {
            loads.view++;
            return 'history-view';
          },
          children: [{ id: 'detail', path: ':key', outlet: 'detail' }],
        },
        { id: 'comments', path: 'today', outlet: 'comments' },
        { id: 'feature.notFound', path: '**' },
      ],
    },
  ]);
  const routes = defineRoutes([
    {
      id: 'workspace',
      path: 'workspaces/:workspaceId',
      children: [
        {
          id: 'workspace.invoices',
          path: 'invoices',
          loadChildren: async () => {
            loads.feature++;
            return feature;
          },
        },
      ],
    },
    {
      id: 'else',
      path: 'else',
      loadChildren: async () => {
        loads.unrelated++;
        return defineRoutes([{ id: 'else.index', path: '' }]);
      },
    },
    { id: 'rootHelp', path: 'help', outlet: 'inspector' },
    { id: 'app.notFound', path: '**' },
  ]);
  const matcher = createRouteMatcher(routes, {
    rootId: 'r',
    lazyAncestors: { items: ['workspace.invoices'] },
  });
  return { matcher, loads, routes };
}
test('cold typed href loads only the indexed feature; components remain deferred', async () => {
  const { matcher, loads } = fixture();
  const href = await matcher.href({
    routeId: 'items',
    params: { workspaceId: 'ac/me', invoiceId: '101' },
    query: { page: 2 },
  });
  expect(href).toBe('/workspaces/ac%2Fme/invoices/101/items?page=2');
  const [x, y] = await Promise.all([
    matcher.recognize(href),
    matcher.recognize('/workspaces/other/invoices/102/items'),
  ]);
  expect(x.get('items')?.params.workspaceId).toBe('ac/me');
  expect(x.get('items')?.queryParams.page).toBe(2);
  expect(y.get('items')?.queryParams.page).toBe(1);
  expect(x.get('items')?.instanceKey).not.toBe(y.get('items')?.instanceKey);
  expect(loads).toEqual({ feature: 1, view: 0, unrelated: 0 });
  expect(
    (await matcher.recognize('/workspaces/a/invoices/i/missing')).get('feature.notFound'),
  ).toBeDefined();
  expect((await matcher.recognize('/missing')).get('app.notFound')).toBeDefined();
  await expect(matcher.recognize(`${href}&page=3`)).rejects.toThrow('invalid-query');
  await expect(
    matcher.href({
      routeId: 'items',
      params: { workspaceId: 'a', invoiceId: 'i' },
      query: { page: 0 },
    }),
  ).rejects.toThrow('invalid-query');
  // These untyped calls must fail at runtime and must also produce a TypeScript diagnostic.
  await expect(
    // @ts-expect-error Unknown IDs are rejected.
    matcher.href({ routeId: 'missing' }),
  ).rejects.toThrow('unknown-route-id');
  await expect(
    // @ts-expect-error workspaceId is inherited and required.
    matcher.href({ routeId: 'items', params: { invoiceId: 'i' } }),
  ).rejects.toThrow('missing-path-parameter');
  await expect(
    matcher.href({
      routeId: 'items',
      params: { workspaceId: 'a', invoiceId: 'i' },
      // @ts-expect-error The codec's input type is numeric.
      query: { page: 'two' },
    }),
  ).rejects.toThrow('invalid-query');
});
test('reuse outlet names, pathless owners and nested named plans; preserve siblings on close', async () => {
  const { matcher, loads } = fixture();
  const url = '/workspaces/a/invoices/i/items?tag=x&tag=y#form';
  const base = await matcher.recognize(url);
  const invoice = base.get('invoice.editor');
  expect(invoice).toBeDefined();
  const one = await matcher.recognize(
    await matcher.outletHref(base, invoice ?? null, 'inspector', ['history']),
  );
  const two = await matcher.recognize(
    await matcher.outletHref(one, one.get('history') ?? null, 'detail', ['a/b']),
  );
  expect(two.get('detail')?.params.key).toBe('a/b');
  expect(two.get('detail')?.params.invoiceId).toBe('i');
  const three = await matcher.recognize(
    await matcher.outletHref(two, two.get('invoice.index') ?? null, 'inspector', []),
  );
  const four = await matcher.recognize(
    await matcher.outletHref(three, null, 'inspector', ['help']),
  );
  expect(four.get('rootHelp')).toBeDefined();
  expect(four.get('index.aside')).toBeDefined();
  const closed = await matcher.recognize(
    await matcher.outletHref(four, four.get('invoice.editor') ?? null, 'inspector', null),
  );
  expect(closed.get('history')).toBeUndefined();
  expect(closed.get('detail')).toBeUndefined();
  expect(closed.get('rootHelp')).toBeDefined();
  expect(closed.get('index.aside')).toBeDefined();
  expect(closed.url.queryPairs).toEqual([
    ['tag', 'x'],
    ['tag', 'y'],
  ]);
  expect(closed.url.fragment).toBe('form');
  await expect(matcher.outletHref(four, invoice ?? null, 'inspector', null)).rejects.toThrow(
    'foreign-owner',
  );
  await expect(matcher.outletHref(four, null, 'missing', null)).rejects.toThrow('unknown-outlet');
  expect(loads.view).toBe(0);
  expect(await four.get('history')?.route.loadComponent?.()).toBe('history-view');
  expect(loads.view).toBe(1);
});
test('failed and duplicate lazy modules never publish partial declarations', async () => {
  let tries = 0;
  const matcher = createRouteMatcher(
    defineRoutes([
      {
        id: 'a',
        path: 'a',
        loadChildren: async () => {
          tries++;
          if (tries === 1) throw new Error('offline');
          return defineRoutes([
            { id: 'x', path: 'x' },
            { id: 'a', path: 'y' },
          ]);
        },
      },
    ]),
    { rootId: 'r' },
  );
  await expect(matcher.recognize('/a/x')).rejects.toThrow('lazy-load-failed');
  await expect(matcher.recognize('/a/x')).rejects.toThrow('duplicate-route-id');
  await expect(matcher.href({ routeId: 'x' })).rejects.toThrow('unknown-route-id');
});
test('recognition handles colliding names and rejects a shadowed typed target', async () => {
  const router = createRouteMatcher(
    defineRoutes([
      { id: 'first', path: ':__proto__' },
      { id: 'literal', path: 'fixed' },
    ]),
    { rootId: 'r' },
  );
  const plan = await router.recognize('/fixed');
  expect(Object.getPrototypeOf(plan.get('first')?.params)).toBeNull();
  expect(Object.getOwnPropertyDescriptor(plan.get('first')?.params, '__proto__')?.value).toBe(
    'fixed',
  );
  await expect(router.href({ routeId: 'literal' })).rejects.toThrow('shadowed-route');
});
test('memory history supports pop, replacement, release and new branches', () => {
  const loc = createMemoryLocation('/a');
  const pops: string[] = [];
  const release = loc.onPop((entry) => pops.push(entry.href));
  loc.push('/b');
  loc.replace('/bb');
  loc.push('/c');
  loc.go(-2);
  expect(loc.current().href).toBe('/a');
  loc.go(1);
  expect(loc.current().href).toBe('/bb');
  loc.push('/new');
  loc.go(1);
  expect(loc.current().href).toBe('/new');
  release();
  loc.go(-1);
  expect(pops).toEqual(['/a', '/bb']);
});
