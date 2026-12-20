import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInjector } from '@joinbud/di';
import { createNavigation, createRouteMatcher } from '@joinbud/router';
import { handleRouteData, prepareRouteDocument } from '@joinbud/router/server';
import { joinbud } from '@joinbud/vite';
import { build } from 'vite';

const cache = join(import.meta.dir, '.cache');
mkdirSync(cache, { recursive: true });
const root = mkdtempSync(join(cache, 'policies-'));
const write = (file: string, text: string) => writeFileSync(join(root, file), text);
async function bundle(server: boolean) {
  const input = join(root, '.joinbud/routes.ts');
  const result = await build({
    root,
    configFile: false,
    logLevel: 'error',
    plugins: [joinbud({ routes: true })],
    build: {
      write: false,
      ssr: server ? input : false,
      minify: false,
      rolldownOptions: { input, preserveEntrySignatures: 'strict', output: { format: 'es' } },
    },
  });
  assert('output' in result);
  const chunks = result.output.filter((item) => item.type === 'chunk');
  assert.equal(chunks.length, 1);
  const [chunk] = chunks;
  assert(chunk.type === 'chunk');
  const code = chunk.code;
  assert(code.includes(server ? 'server-secret-sentinel' : 'client-only-sentinel'));
  assert(!code.includes(server ? 'client-only-sentinel' : 'server-secret-sentinel'));
  const file = join(root, `${crypto.randomUUID()}.mjs`);
  writeFileSync(file, code);
  return import(file);
}
try {
  write(
    'package.json',
    JSON.stringify({ type: 'module', dependencies: { '@joinbud/router': '*' } }),
  );
  write(
    'joinbud.routes.json',
    JSON.stringify({
      entry: 'tree.ts',
      serverPolicies: 'policy.server.ts',
      clientPolicies: 'policy.client.ts',
    }),
  );
  write(
    'tree.ts',
    `import {defineRoutes} from '@joinbud/router';
 export const routes=defineRoutes([{id:'parent',path:'docs',children:[{id:'doc',path:':id',canActivate:[()=>true],resolve:{shared:()=>42}}]}]);`,
  );
  write(
    'policy.server.ts',
    `export const policies={doc:{canActivate:[()=>false],resolve:{data:()=> 'server-secret-sentinel'}}};`,
  );
  write(
    'policy.client.ts',
    `export const policies={doc:{canActivate:[()=>true],resolve:{hint:()=> 'client-only-sentinel'}}};`,
  );
  const client = await bundle(false);
  const server = await bundle(true);
  const check = Bun.spawnSync(
    [
      'bun',
      '--bun',
      'tsc',
      '--ignoreConfig',
      '--noEmit',
      '--strict',
      '--skipLibCheck',
      '--module',
      'esnext',
      '--moduleResolution',
      'bundler',
      '--target',
      'es2023',
      '--allowImportingTsExtensions',
      '.joinbud/routes.ts',
    ],
    { cwd: root },
  );
  assert.equal(check.exitCode, 0, check.stdout.toString() + check.stderr.toString());
  assert.equal(client.routeGeneration, server.routeGeneration);
  const rootId = 'policies';
  const plan = await createRouteMatcher(client.routes, { rootId }).recognize('/docs/1');
  assert.equal(plan.matches.at(-1)?.route.canActivate?.length, 2);
  const browser = createNavigation(createRouteMatcher(client.routes, { rootId }), {
    injector: createInjector(),
  });
  await assert.rejects(browser.navigate('/docs/1'), /missing-route-data-endpoint/);
  browser.dispose();
  const matcher = createRouteMatcher(server.routes, { rootId });
  const options = { generation: server.routeGeneration, selectData: () => ({}) };
  const denied = await prepareRouteDocument(new Request('http://test/docs/1'), matcher, options);
  assert(denied instanceof Response);
  assert.equal(denied.status, 403);
  const data = await handleRouteData(
    new Request('http://test/data', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        protocol: 1,
        rootId,
        generation: client.routeGeneration,
        href: plan.href,
        instanceKeys: plan.matches.map((row) => row.instanceKey),
      }),
    }),
    matcher,
    options,
  );
  assert.equal(data.status, 403);
  write(
    'policy.server.ts',
    `export const policies={doc:{canActivate:[()=>true],resolve:{data:()=> 'server-secret-sentinel'}}};`,
  );
  const updated = await bundle(false);
  assert.notEqual(updated.routeGeneration, client.routeGeneration);
  const allowed = await bundle(true);
  const document = await prepareRouteDocument(
    new Request('http://test/docs/1'),
    createRouteMatcher(allowed.routes, { rootId }),
    {
      generation: updated.routeGeneration,
      selectData: (row): Record<string, number> =>
        row.match.route.id === 'doc' ? { shared: Number(row.data.shared) } : {},
    },
  );
  assert(!(document instanceof Response));
  const transfer = document.transfer;
  document.close();
  assert(!JSON.stringify(transfer).includes('server-secret-sentinel'));
  const approved = createNavigation(createRouteMatcher(updated.routes, { rootId }), {
    injector: createInjector(),
    generation: updated.routeGeneration,
    loadData: async () => ({ status: 'data', transfer }),
  });
  assert.equal((await approved.navigate('/docs/1')).status, 'committed');
  const row = Array.from(approved.current()?.routes.values() ?? []).at(-1);
  assert.equal(row?.data.shared, 42);
  assert.equal(row?.data.hint, 'client-only-sentinel');
  approved.dispose();
  console.log(
    'Verified production policy separation, authoritative GET and POST checks and shared generation.',
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
