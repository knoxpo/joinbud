import './verify-policies.mts';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { joinbud } from '@joinbud/vite';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const cache = join(import.meta.dir, '.cache');
mkdirSync(cache, { recursive: true });
const root = mkdtempSync(join(cache, 'live-'));
const write = (file: string, source: string) => writeFileSync(join(root, file), source);
const contract = () => readFileSync(join(root, '.joinbud/routes.ts'), 'utf8');
const definitions = `
import {defineRoutes} from '@joinbud/router';
import {service} from '@joinbud/di';
const draft = service(()=>({dirty:true}),{name:'draft'});
export const routes=defineRoutes([
{id:'editor',path:'editor',providers:[draft],query:{page:{parse:values=>Number(values[0]??1),serialize:n=>[String(n)]}}},
{id:'slow',path:'slow',resolve:{data:()=>globalThis.slowRead()}},
]);`;
write(
  'package.json',
  JSON.stringify({ type: 'module', dependencies: { '@joinbud/router': '*', '@joinbud/di': '*' } }),
);
write('joinbud.routes.json', JSON.stringify({ entry: 'routes.ts' }));
write('routes.ts', definitions);
write(
  'index.html',
  '<input aria-label="Draft"><output></output><script type="module" src="/main.ts"></script>',
);
write(
  'main.ts',
  `
import {createInjector} from '@joinbud/di';
import {createNavigation,createRouteMatcher} from '@joinbud/router';
import {routes, routeGeneration, routeGenerationSignal} from './.joinbud/routes.ts';
const nav=createNavigation(createRouteMatcher(routes,{rootId:'app'}),{injector:createInjector(),generation:routeGeneration,generationSignal:routeGenerationSignal});
const output=document.querySelector('output');
await nav.navigate('/editor');
const snapshot=nav.current();
if(!snapshot || !routeGenerationSignal) throw Error('No active generation');
output.textContent=routeGeneration;
globalThis.slowRead=()=>new Promise(resolve=>{
  globalThis.finish=resolve;
  document.body.dataset.pending='yes';
});
nav.navigate('/slow').then(async result=>{
  globalThis.finish(42);
  const retry=await nav.navigate('/editor');
  output.textContent=[result.status,retry.status,nav.current()===snapshot].join('/');
});
`,
);
const server = await createServer({
  root,
  configFile: false,
  logLevel: 'silent',
  plugins: [joinbud({ routes: true })],
  server: { host: '127.0.0.1', port: 0 },
  optimizeDeps: { noDiscovery: true, include: [] },
});
try {
  await server.listen();
  const browser = await chromium.launch({
    channel: process.env.CHROME_PATH ? undefined : 'chrome',
    executablePath: process.env.CHROME_PATH,
    headless: true,
  });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(10000);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const url = server.resolvedUrls?.local[0];
    assert(url);
    await page.goto(url);
    await page.locator('body[data-pending=yes]').waitFor();
    const output = page.locator('output');
    const first = await output.textContent();
    assert(first);
    const previous = contract();
    assert.match(first, /^[a-f0-9]{64}$/);
    assert(previous.includes(first));
    assert.equal((await server.ssrLoadModule('/.joinbud/routes.ts')).routeGeneration, first);
    const input = page.getByLabel('Draft');
    await input.fill('keep me');
    const notice = page.getByRole('alert');
    write('routes.ts', definitions.replace("id:'slow'", "id:'editor'"));
    await notice.waitFor();
    assert.match((await notice.textContent()) ?? '', /JB-ROUTE-001/);
    assert.equal(contract(), previous);
    assert.equal(await output.textContent(), first);
    await assert.rejects(server.ssrLoadModule('/.joinbud/routes.ts'), /JB-ROUTE-001/);
    let revision = first;
    const added = definitions.replace(']);', "{id:'another',path:'more'},]);");
    for (const change of [
      added,
      definitions,
      definitions.replace("id:'editor'", "id:'changed'"),
      definitions.replace("path:'editor'", "path:'changed'"),
      definitions.replace('??1', '??2'),
      definitions.replace('dirty:true', 'dirty:false'),
      definitions.replace('slowRead()', 'slowRead(1)'),
    ]) {
      // Vite's Linux watcher suppresses same-path changes for 50 ms.
      // These are distinct editor saves, outside any measured latency window.
      await Bun.sleep(150);
      write('routes.ts', change);
      await page.waitForFunction((last) => {
        const value = document
          .querySelector('[data-joinbud-routes]')
          ?.getAttribute('data-joinbud-routes');
        return value && value !== 'error' && value !== last;
      }, revision);
      const next = await notice.getAttribute('data-joinbud-routes');
      assert(next);
      revision = next;
      assert(contract().includes(`export const routeGeneration = "${revision}"`));
      const ssr = await server.ssrLoadModule('/.joinbud/routes.ts');
      assert.equal(ssr.routeGeneration, revision);
      assert.equal(ssr.routeGenerationSignal, undefined);
      assert.equal(await input.inputValue(), 'keep me');
      assert.equal(await output.textContent(), 'cancelled/cancelled/true');
      console.log('Verified route revision', revision);
    }
    await page.reload();
    await page.locator('body[data-pending=yes]').waitFor();
    assert.equal(await output.textContent(), revision);
    assert.deepEqual(errors, []);
    console.log(
      'Verified invalid and recovered live route edits, seven contract changes, server revisions, retained draft, stale resolver cancellation and explicit reset.',
    );
  } finally {
    await browser.close();
  }
} finally {
  await server.close();
  rmSync(root, { recursive: true, force: true });
}
