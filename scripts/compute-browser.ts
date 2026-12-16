// Compute in a real browser engine: the production bundle of each bundler loads its module
// over HTTP, runs a call on the page's thread and in the worker, and stops a running call.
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
symlinkSync(resolve('packages/compute'), join(root, 'node_modules/@joinbud/compute'), 'dir');
writeFileSync(
  join(root, 'index.html'),
  '<!doctype html><html><body><script type="module" src="./main.js"></script></body></html>',
);
writeFileSync(
  join(root, 'main.js'),
  `import { scale, spin } from 'virtual:joinbud/compute/accounting';
globalThis.joinbudCompute = {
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
          return new Response(readFileSync(file), {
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
      await page.goto(`http://127.0.0.1:${server.port}/`);
      await page.waitForFunction(() => 'joinbudCompute' in window);
      assert.equal(await page.evaluate(() => window.joinbudCompute.inline()), '42', bundler);
      assert.equal(await page.evaluate(() => window.joinbudCompute.worker()), '42', bundler);
      assert.equal(await page.evaluate(() => window.joinbudCompute.cancel()), 'CANCELLED', bundler);
      // The worker was replaced after the stop, and the next call uses the new one.
      assert.equal(await page.evaluate(() => window.joinbudCompute.worker()), '42', bundler);
      assert.deepEqual(errors, [], bundler);
      await page.close();
      console.log(`compute in Chromium, ${bundler} build: thread, worker and cancellation pass`);
    } finally {
      await server.stop(true);
    }
  }
} finally {
  await browser.close();
}
