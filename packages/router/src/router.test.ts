import { expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { createInjector, service } from '@joinbud/di';
import {
  createMemoryLocation,
  createNavigation,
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
test('A-54: incompatible eager/lazy/redirect fields are rejected; redirects are explicit outcomes', async () => {
  const conflict = (route: Record<string, unknown>) => () =>
    createRouteMatcher(defineRoutes([{ id: 'x', path: 'x', ...route }]), { rootId: 'r' });
  expect(conflict({ children: [], loadChildren: async () => [] })).toThrow(
    'conflicting-route-fields',
  );
  expect(conflict({ redirectTo: '/y', component: 'view' })).toThrow('conflicting-route-fields');
  expect(conflict({ redirectTo: '/y', resolve: { a: () => 1 } })).toThrow(
    'conflicting-route-fields',
  );
  expect(conflict({ redirectTo: 'relative' })).toThrow('root-relative-required');
  const matcher = createRouteMatcher(
    defineRoutes([
      { id: 'old', path: 'old', redirectTo: '/new?b=1&a=2' },
      { id: 'new', path: 'new' },
    ]),
    { rootId: 'r' },
  );
  const navigation = createNavigation(matcher, { injector: createInjector() });
  expect(await navigation.navigate('/old')).toEqual({ status: 'redirect', href: '/new?a=2&b=1' });
  expect(navigation.current()).toBeUndefined();
});
test('A-55: lazy children cannot shadow inherited parameters; failed imports never fall back to **', async () => {
  const shadow = createRouteMatcher(
    defineRoutes([
      {
        id: 'workspace',
        path: 'workspaces/:workspaceId',
        loadChildren: async () => defineRoutes([{ id: 'inner', path: ':workspaceId' }]),
      },
    ]),
    { rootId: 'r' },
  );
  await expect(shadow.recognize('/workspaces/a/b')).rejects.toThrow('shadowed-path-parameter');
  let fail = true;
  const lazy = createRouteMatcher(
    defineRoutes([
      {
        id: 'feature',
        path: 'feature',
        loadChildren: async () => {
          if (fail) throw new Error('offline');
          return defineRoutes([{ id: 'feature.page', path: 'page' }]);
        },
      },
      { id: 'notFound', path: '**' },
    ]),
    { rootId: 'r' },
  );
  const failure = await lazy.recognize('/feature/page').catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(RouteError);
  expect((failure as RouteError).code).toBe('lazy-load-failed');
  expect((failure as RouteError).cause).toEqual(new Error('offline'));
  fail = false;
  expect((await lazy.recognize('/feature/page')).get('feature.page')).toBeDefined();
});
test('A-56: typed targets require required query fields and exclude params and wildcard IDs', async () => {
  const tag = {
    required: true,
    parse: (values: readonly string[]) => {
      if (values.length !== 1) throw new RangeError('tag');
      return values[0];
    },
    serialize: (value: string) => [value],
  } as const;
  const routes = defineRoutes([
    { id: 'search', path: 'search', query: { tag, page: pagination } },
    { id: 'plain', path: 'plain' },
    { id: 'notFound', path: '**' },
  ]);
  const matcher = createRouteMatcher(routes, { rootId: 'r' });
  expect(await matcher.href({ routeId: 'search', query: { tag: 'x' } })).toBe('/search?tag=x');
  // @ts-expect-error The required tag field is missing.
  await expect(matcher.href({ routeId: 'search', query: { page: 2 } })).rejects.toThrow(
    'missing-query-field',
  );
  // @ts-expect-error A route with a required field needs a query object.
  await expect(matcher.href({ routeId: 'search' })).rejects.toThrow('missing-query-field');
  // @ts-expect-error The route declares no path parameters.
  await expect(matcher.href({ routeId: 'plain', params: { id: '1' } })).rejects.toThrow(
    'unknown-path-parameter',
  );
  // @ts-expect-error Wildcard routes are not ordinary typed targets.
  await expect(matcher.href({ routeId: 'notFound' })).rejects.toThrow('wildcard-link');
});
test('A-58: strict query schemas reject unknown keys; array codecs round-trip repeated fields', async () => {
  const tags: QueryCodec<readonly string[], readonly string[]> = {
    parse: (values) => Object.freeze([...values]),
    serialize: (values) => values,
  };
  const matcher = createRouteMatcher(
    defineRoutes([
      { id: 'strict', path: 'strict', strictQuery: true, query: { tag: tags } },
      { id: 'loose', path: 'loose', query: { tag: tags } },
    ]),
    { rootId: 'r' },
  );
  await expect(matcher.recognize('/strict?tag=x&other=1')).rejects.toThrow('unknown-query-key');
  const loose = await matcher.recognize('/loose?tag=x&other=1');
  expect(loose.get('loose')?.queryParams).toEqual({ tag: ['x'] });
  expect(loose.get('loose')?.queryParamMap.get('other')).toBe('1');
  await expect(
    // @ts-expect-error Unknown typed query keys are rejected.
    matcher.href({ routeId: 'loose', query: { other: '1' } }),
  ).rejects.toThrow('unknown-query-key');
  const href = await matcher.href({ routeId: 'strict', query: { tag: ['x', 'y'] } });
  expect(href).toBe('/strict?tag=x&tag=y');
  const plan = await matcher.recognize(href);
  expect(plan.get('strict')?.queryParams.tag).toEqual(['x', 'y']);
  expect(plan.get('strict')?.queryParamMap.getAll('tag')).toEqual(['x', 'y']);
  expect(plan.href).toBe(href);
});
test('A-66: required named outlets need a branch; a rejected plan keeps committed siblings', async () => {
  const matcher = createRouteMatcher(
    defineRoutes([
      {
        id: 'editor',
        path: 'editor',
        requiredOutlets: ['inspector'],
        children: [
          { id: 'editor.index', path: '' },
          { id: 'inspector.summary', path: '', outlet: 'inspector' },
          { id: 'inspector.history', path: 'history', outlet: 'inspector' },
          { id: 'comments', path: 'today', outlet: 'comments' },
        ],
      },
    ]),
    { rootId: 'r' },
  );
  await expect(matcher.recognize('/editor')).rejects.toThrow('missing-required-outlet');
  const owner = [[null, 'editor']] as const;
  const url = (outlets: RouteUrl['outlets']) =>
    serializeRouteUrl({ primary: ['editor'], queryPairs: [], outlets, fragment: null });
  const navigation = createNavigation(matcher, { injector: createInjector() });
  expect(
    (
      await navigation.navigate(
        url([
          [owner, 'inspector', ['history']],
          [owner, 'comments', ['today']],
        ]),
      )
    ).status,
  ).toBe('committed');
  const committed = navigation.current();
  if (!committed) throw new Error('not committed');
  await expect(
    matcher.outletHref(committed.plan, committed.plan.get('editor') ?? null, 'inspector', null),
  ).rejects.toThrow('missing-required-outlet');
  await expect(navigation.navigate(url([[owner, 'comments', ['today']]]))).rejects.toThrow(
    'missing-required-outlet',
  );
  expect(navigation.current()).toBe(committed);
  expect(navigation.current()?.plan.get('comments')).toBeDefined();
  expect(navigation.current()?.plan.get('inspector.history')).toBeDefined();
  const replaced = await navigation.navigate(
    url([
      [owner, 'inspector', []],
      [owner, 'comments', ['today']],
    ]),
  );
  expect(replaced.status).toBe('committed');
  expect(navigation.current()?.plan.get('inspector.summary')).toBeDefined();
});
test('A-67: seeded random nested outlet trees round-trip; length and depth limits reject', () => {
  let seed = 0x5eed;
  const next = () => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return seed / 2 ** 32;
  };
  const pick = <T>(items: readonly T[]) => items[Math.floor(next() * items.length)];
  const alphabet = [
    'a',
    'Z',
    '0',
    '-',
    '.',
    '~',
    ' ',
    '/',
    '%',
    '+',
    '&',
    '=',
    '#',
    '?',
    'é',
    'ж',
    '😀',
    '"',
    '[',
    ':',
  ];
  const text = (min: number) => {
    let value = '';
    const size = min + Math.floor(next() * 5);
    for (let i = 0; i < size; i++) value += pick(alphabet);
    return value === '.' || value === '..' ? `${value}x` : value;
  };
  const segments = (max: number) => Array.from({ length: Math.floor(next() * max) }, () => text(1));
  const sort = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  for (let run = 0; run < 300; run++) {
    const outlets: [OwnerTrail, string, string[]][] = [];
    const addresses = new Set<string>();
    const count = Math.floor(next() * 6);
    for (let i = 0; i < count; i++) {
      const base = outlets.length && next() < 0.6 ? pick(outlets) : undefined;
      const trail: OwnerTrail = base
        ? [...base[0], [base[1], text(1)]]
        : Array.from(
            { length: Math.floor(next() * 3) },
            () => [next() < 0.5 ? null : text(1), text(1)] as const,
          );
      const name = text(1);
      const address = JSON.stringify([trail, name]);
      if (addresses.has(address)) continue;
      addresses.add(address);
      outlets.push([trail, name, segments(3)]);
    }
    const queryPairs = Array.from(
      { length: Math.floor(next() * 5) },
      () => [text(1), text(0)] as const,
    ).filter(([key]) => key !== '__jb_outlet');
    const fragment = next() < 0.5 ? text(1) : null;
    const state: RouteUrl = { primary: segments(4), queryPairs, outlets, fragment };
    const href = serializeRouteUrl(state);
    const parsed = parseRouteUrl(href);
    expect(parsed).toEqual({
      primary: state.primary,
      queryPairs: [...queryPairs].sort((a, b) => sort(a[0], b[0])),
      outlets: [...outlets].sort(
        (a, b) =>
          a[0].length - b[0].length ||
          sort(JSON.stringify(a[0]), JSON.stringify(b[0])) ||
          sort(a[1], b[1]),
      ),
      fragment,
    });
    expect(serializeRouteUrl(parsed)).toBe(href);
  }
  const deep: OwnerTrail = Array.from({ length: 33 }, (_, i) => [null, `r${i}`] as const);
  const tooDeep = {
    primary: [],
    queryPairs: [],
    outlets: [[deep, 'x', []] as const],
    fragment: null,
  };
  expect(() => serializeRouteUrl(tooDeep)).toThrow('outlet-too-deep');
  expect(() =>
    parseRouteUrl(`/?__jb_outlet=${encodeURIComponent(JSON.stringify([deep, 'x', []]))}`),
  ).toThrow('outlet-too-deep');
  expect(() =>
    serializeRouteUrl({ ...tooDeep, outlets: [[deep.slice(1), 'x', []]] }),
  ).not.toThrow();
  expect(() => parseRouteUrl(`/${'a'.repeat(8192)}`)).toThrow('url-too-long');
  expect(() =>
    serializeRouteUrl({ primary: ['é'.repeat(1400)], queryPairs: [], outlets: [], fragment: null }),
  ).toThrow('url-too-long');
});
test('A-69: prefetch imports lazy modules only, honours canMatch, and failures do not poison navigation', async () => {
  const counts = { children: 0, component: 0, unrelated: 0, guard: 0, service: 0 };
  let fail = true;
  const scoped = service(
    () => {
      counts.service++;
      return {};
    },
    { name: 'scoped', providedIn: null },
  );
  const matcher = createRouteMatcher(
    defineRoutes([
      {
        id: 'feature',
        path: 'feature',
        providers: [scoped],
        canActivate: [
          () => {
            counts.guard++;
            return true;
          },
        ],
        canDeactivate: [
          () => {
            counts.guard++;
            return true;
          },
        ],
        loadChildren: async () => {
          counts.children++;
          if (fail) throw new Error('offline');
          return defineRoutes([
            {
              id: 'feature.page',
              path: 'page',
              loadComponent: async () => {
                counts.component++;
                return 'page';
              },
            },
          ]);
        },
      },
      {
        id: 'guarded',
        path: 'guarded',
        canMatch: [
          () => {
            counts.guard++;
            return true;
          },
        ],
        loadChildren: async () => {
          counts.unrelated++;
          return [];
        },
      },
      { id: 'notFound', path: '**' },
    ]),
    { rootId: 'r' },
  );
  await expect(matcher.prefetch('/feature/page')).rejects.toThrow('lazy-load-failed');
  fail = false;
  await matcher.prefetch('/feature/page');
  await matcher.prefetch('/guarded/x');
  expect(counts).toEqual({ children: 2, component: 1, unrelated: 0, guard: 0, service: 0 });
  const navigation = createNavigation(matcher, { injector: createInjector() });
  expect((await navigation.navigate('/feature/page')).status).toBe('committed');
  expect(counts.guard).toBe(1);
  expect(counts.children).toBe(2);
});
