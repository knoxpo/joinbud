// Compute in a real browser engine: the production bundle of each bundler loads its module
// over HTTP, runs a call on the page's thread and in the worker, and stops a running call.
// Before that, a server bundle computes a result with its own module, the page receives it in
// the document and shows it without loading WebAssembly (PRD 16.6, iteration 2.4).
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { build as viteBuild } from 'vite';
import { build as bunBuild } from '../packages/bun/src/index';
import { joinbud } from '../packages/vite/src/index';

interface Fixture {
  inline(): Promise<string>;
  worker(): Promise<string>;
  cancel(): Promise<string>;
  hydrate(): Promise<string>;
  overflow(): Promise<string>;
}
declare global {
  interface Window {
    joinbudCompute: Fixture;
  }
}

const crate = resolve('compute/fixtures/accounting');
const root = resolve('compute/target/tests/browser');
rmSync(root, { recursive: true, force: true });
// The application has the runtime installed, as a real one would.
mkdirSync(join(root, 'node_modules/@joinbud'), { recursive: true });
for (const name of ['compute', 'resource', 'signals'])
  symlinkSync(resolve('packages', name), join(root, 'node_modules/@joinbud', name), 'dir');
// Shared by the server and the page: the same resource definition on both sides.
writeFileSync(
  join(root, 'shared.js'),
  `import { computeResource } from '@joinbud/compute/resource';
export const big = 4611686018427387903n;
export const failure = (work) => work.then(() => 'none', (error) => error.code + ':' + error.message);
export const invoice = (scale, owner) =>
  computeResource({
    owner,
    params: () => ({ value: big, factor: 2 }),
    compute: (p, options) => scale(p.value, p.factor, options),
    transfer: { scope: 'invoice', version: '1', key: (p) => p.value + '*' + p.factor, maxAgeMs: 60_000 },
  });
`,
);
writeFileSync(
  join(root, 'server.js'),
  `import { scale } from 'virtual:joinbud/compute/accounting';
import { big, failure, invoice } from './shared.js';
export async function render() {
  const resource = invoice(scale);
  const result = await resource.preload();
  return { value: String(result.value), record: resource.transfer(), overflow: await failure(scale(big, 4)) };
}
`,
);
writeFileSync(
  join(root, 'index.html'),
  '<!doctype html><html><body><script type="module" src="./main.js"></script></body></html>',
);
writeFileSync(
  join(root, 'main.js'),
  `import { scale, spin } from 'virtual:joinbud/compute/accounting';
import { createReactiveScope } from '@joinbud/signals';
import { big, failure, invoice } from './shared.js';
globalThis.joinbudCompute = {
  async hydrate() {
    const owner = createReactiveScope();
    const resource = invoice(scale, owner);
    const seeded = resource.seed(globalThis.joinbudRecord);
    owner.activate();
    resource.activate();
    await new Promise((done) => setTimeout(done, 50));
    const shown = seeded + ':' + resource.status() + ':' + String(resource.value());
    owner.dispose();
    return shown;
  },
  overflow: () => failure(scale(big, 4)),
  inline: () => scale(21n, 2).then(String),
  worker: () => scale(21n, 2, { background: true }).then(String),
  async cancel() {
    const running = new AbortController();
    const call = spin(4_000_000_000, { background: true, signal: running.signal });
    setTimeout(() => running.abort(), 100);
    const started = performance.now();
    const code = await call.then(() => 'finished', (error) => error.code);
    return code + (performance.now() - started < 5000 ? '' : ' late');
  },
};
`,
);

await viteBuild({
  root,
  configFile: false,
  logLevel: 'warn',
  plugins: [joinbud({ compute: [crate] })],
  build: { outDir: 'dist-vite' },
});
// The server bundle carries its own module, linked for what the server calls.
await viteBuild({
  root,
  configFile: false,
  logLevel: 'warn',
  plugins: [joinbud({ compute: [crate] })],
  build: { ssr: 'server.js', outDir: 'dist-server' },
});
const rendered: { value: string; record: unknown; overflow: string } = await (
  await import(join(root, 'dist-server/server.js'))
).render();
assert.equal(rendered.value, '9223372036854775806');
assert.equal(rendered.overflow, 'DOMAIN_ERROR:overflow');
const state = `<script>globalThis.joinbudRecord = ${JSON.stringify(rendered.record).replaceAll('<', '\\u003c')}</script>`;
await bunBuild({
  root,
  outdir: 'dist-bun',
  compute: [crate],
});

const types: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.wasm': 'application/wasm',
};
const browser = await chromium.launch({
  headless: true,
  channel: process.env.CHROME_PATH ? undefined : 'chrome',
  executablePath: process.env.CHROME_PATH,
});
try {
  for (const bundler of ['vite', 'bun']) {
    const dist = join(root, `dist-${bundler}`);
    const server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch(request) {
        const path = new URL(request.url).pathname;
        const file = join(dist, path === '/' ? 'index.html' : path);
        if (!file.startsWith(dist)) return new Response(null, { status: 403 });
        try {
          const body =
            path === '/'
              ? readFileSync(file, 'utf8').replace('<body>', `<body>${state}`)
              : readFileSync(file);
          return new Response(body, {
            headers: { 'content-type': types[extname(file)] ?? 'application/octet-stream' },
          });
        } catch {
          return new Response(null, { status: 404 });
        }
      },
    });
    try {
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      const modules: string[] = [];
      page.on('request', (request) => {
        if (request.url().endsWith('.wasm')) modules.push(request.url());
      });
      await page.goto(`http://127.0.0.1:${server.port}/`);
      await page.waitForFunction(() => 'joinbudCompute' in window);
      // The server's exact 64-bit result is shown without computing or loading the module.
      assert.equal(
        await page.evaluate(() => window.joinbudCompute.hydrate()),
        'true:success:9223372036854775806',
        bundler,
      );
      assert.deepEqual(modules, [], bundler);
      // The same Rust error has the same code and message on the server and in the browser.
      assert.equal(await page.evaluate(() => window.joinbudCompute.overflow()), rendered.overflow);
      assert.equal(modules.length, 1, bundler);
      assert.equal(await page.evaluate(() => window.joinbudCompute.inline()), '42', bundler);
      assert.equal(await page.evaluate(() => window.joinbudCompute.worker()), '42', bundler);
      assert.equal(await page.evaluate(() => window.joinbudCompute.cancel()), 'CANCELLED', bundler);
      // The worker was replaced after the stop, and the next call uses the new one.
      assert.equal(await page.evaluate(() => window.joinbudCompute.worker()), '42', bundler);
      assert.deepEqual(errors, [], bundler);
      await page.close();
      console.log(
        `compute in Chromium, ${bundler} build: server result reused, thread, worker and cancellation pass`,
      );
    } finally {
      await server.stop(true);
    }
  }
} finally {
  await browser.close();
}
