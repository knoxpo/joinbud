import { expect, spyOn, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  createRouteMatcher,
  defineQuery,
  query,
  type RouteDefinition,
  type RouteTable,
} from '../packages/router/src/index.ts';
import { parityAsync } from './aot-parity.ts';

const page = defineQuery({ page: query.integer({ default: 1, min: 1 }) });
const routes = [
  { id: 'home', path: '' },
  {
    id: 'shop',
    path: 'shop/:shopId',
    query: page,
    children: [
      { id: 'shop.index', path: '' },
      { id: 'shop.item', path: 'items/:itemId' },
      { id: 'shop.panel', path: 'panel', outlet: 'side' },
    ],
  },
  { id: 'lazy', path: 'lazy', loadChildren: async () => [{ id: 'lazy.leaf', path: 'leaf/:x' }] },
  { id: 'missing', path: '**' },
] satisfies RouteDefinition[];

// What `joinbud routes generate` emits for these declarations.
function tableOf(list: readonly RouteDefinition[], out: Record<string, string[]> = {}) {
  for (const r of list) {
    out[r.id] = r.path === '' ? [] : r.path.split('/');
    if (r.children) tableOf(r.children, out);
  }
  return out;
}
const routeTable: RouteTable = {
  format: 1,
  patterns: { ...tableOf(routes), 'lazy.leaf': ['leaf', ':x'] },
};
const jit = createRouteMatcher(routes, { rootId: 'app' });
const aot = createRouteMatcher(routes, { rootId: 'app', routeTable });
const plan = async (m: typeof jit, href: string) =>
  (await m.recognize(href)).matches.map((x) => [x.route.id, x.trail, x.params, x.queryParams]);

test('recognition agrees in JIT and AOT, errors included', async () => {
  const hrefs = [
    '/',
    '/shop/7',
    '/shop/7?page=3',
    '/shop/7?page=x',
    '/shop/7/items/9',
    '/shop/7(side:panel)',
    '/lazy/leaf/1',
    '/lazy/nope',
    '/anything/else',
    '/shop/7(nowhere:panel)',
  ];
  expect(
    await parityAsync(
      hrefs,
      (h) => plan(jit, h),
      (h) => plan(aot, h),
    ),
  ).toEqual([]);
});

test('links agree in JIT and AOT, errors included', async () => {
  const targets = [
    { routeId: 'shop.item', params: { shopId: 'a', itemId: 'b' }, query: { page: 2 } },
    { routeId: 'shop.item', params: { shopId: 'a' } },
    { routeId: 'lazy.leaf', params: { x: '1' } },
    { routeId: 'missing' },
    { routeId: 'nope' },
  ];
  expect(
    await parityAsync(
      targets,
      (t) => jit.href(t as never),
      (t) => aot.href(t as never),
    ),
  ).toEqual([]);
});

test('a stale table entry and an invalid route still fail like JIT', async () => {
  const bad = [{ id: 'bad', path: 'a//b' }] satisfies RouteDefinition[];
  const stale: RouteTable = { format: 1, patterns: { bad: ['a', 'b'] } };
  const make = (table?: RouteTable) => () =>
    createRouteMatcher(bad, { rootId: 'x', routeTable: table });
  expect(await parityAsync([0], make(), make(stale))).toEqual([]);
  expect(make(stale)).toThrow();
});

test('an unknown table format warns and falls back to JIT', async () => {
  const warn = spyOn(console, 'warn').mockImplementation(() => {});
  const future = createRouteMatcher(routes, {
    rootId: 'app',
    routeTable: { format: 99, patterns: { home: ['wrong'] } },
  });
  expect(warn).toHaveBeenCalledTimes(1);
  warn.mockRestore();
  expect(await plan(future, '/')).toEqual(await plan(jit, '/'));
});

test('route generation emits the table and rejects an invalid path at build time', () => {
  const cli = resolve(import.meta.dir, '../target/debug/joinbud');
  const dir = mkdtempSync(join(tmpdir(), 'jb-aot-router-'));
  try {
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({ name: 'x', type: 'module', dependencies: { '@joinbud/router': '*' } }),
    );
    writeFileSync(join(dir, 'joinbud.routes.json'), JSON.stringify({ entry: 'routes.ts' }));
    const write = (path: string) =>
      writeFileSync(
        join(dir, 'routes.ts'),
        `import { defineRoutes } from '@joinbud/router';
export const routes = defineRoutes([{ id: 'a', path: ${JSON.stringify(path)}, children: [{ id: 'a.b', path: ':id' }] }]);`,
      );
    const generate = () => Bun.spawnSync([cli, 'routes', 'generate'], { cwd: dir });
    write('docs/:slug');
    expect(generate().exitCode).toBe(0);
    const saved = readFileSync(join(dir, '.joinbud/routes.ts'), 'utf8');
    expect(saved).toContain(
      'export const routeTable = { format: 1, patterns: {"a":["docs",":slug"],"a.b":[":id"]} } as const;',
    );
    write('docs/../x');
    const failed = generate();
    expect(failed.exitCode).not.toBe(0);
    expect(failed.stderr.toString()).toContain(
      "JB-ROUTE-003: route 'a' has invalid path 'docs/../x' (dot-segment)",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
