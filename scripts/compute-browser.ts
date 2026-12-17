// Compute in a real browser engine: the production bundle of each bundler loads its module
// over HTTP, runs a call on the page's thread and in the worker, and stops a running call.
// Before that, a server bundle computes a result with its own module, the page receives it in
// the document and shows it without loading WebAssembly (PRD 16.6, iteration 2.4). Last, a
// page of the development server keeps a binding while the Rust source is edited, broken and
// repaired.
//
// COMPUTE_BROWSERS picks the engines, comma separated: chromium (the default), firefox, webkit.
// Firefox and WebKit are Playwright's builds (`bun x playwright-core install firefox webkit`).
// `--bench` also times calls in each engine and writes test-results/compute-browser.json.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { chromium, firefox, webkit } from 'playwright-core';
import { createServer, build as viteBuild } from 'vite';
import { build as bunBuild } from '../packages/bun/src/index';
import { joinbud } from '../packages/vite/src/index';
import { variantCrate } from '../tests/compute-build';

interface Fixture {
  inline(): Promise<string>;
  worker(): Promise<string>;
  cancel(): Promise<string>;
  hydrate(): Promise<string>;
  overflow(): Promise<string>;
  first(): Promise<number>;
  bench(): Promise<Record<string, number>>;
}
declare global {
  interface Window {
    joinbudCompute: Fixture;
    joinbudScale(): Promise<string>;
    joinbudHeld(): Promise<string>;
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
  `import { calculateAverage, scale, spin } from 'virtual:joinbud/compute/accounting';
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
  // Milliseconds for the very first call: fetch, compile, instantiate and run.
  async first() {
    const started = performance.now();
    await scale(21n, 2);
    return performance.now() - started;
  },
  // Microseconds per call, averaged over a loop: browser clocks are too coarse for one call.
  async bench() {
    const time = async (work, count) => {
      await work();
      const started = performance.now();
      for (let i = 0; i < count; i++) await work();
      return ((performance.now() - started) * 1000) / count;
    };
    const values = Float64Array.from({ length: 100_000 }, (_, i) => i);
    const background = { background: true };
    return {
      'tiny thread': await time(() => scale(21n, 2), 2000),
      'tiny worker': await time(() => scale(21n, 2, background), 500),
      'average-100000 thread': await time(() => calculateAverage(values), 50),
      'average-100000 worker': await time(() => calculateAverage(values, background), 50),
      'spin-2000000 thread': await time(() => spin(2_000_000), 5),
      'spin-2000000 worker': await time(() => spin(2_000_000, background), 5),
    };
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
// Development server: a page that keeps a binding while the crate behind it is edited.
const plusOne = (source: string) =>
  source.replace(
    'checked(value, i64::from(factor)).ok_or_else',
    'checked(value, i64::from(factor)).map(|v| v + 1).ok_or_else',
  );
const devRoot = join(root, 'dev');
mkdirSync(join(devRoot, 'node_modules/@joinbud'), { recursive: true });
symlinkSync(resolve('packages/compute'), join(devRoot, 'node_modules/@joinbud/compute'), 'dir');
writeFileSync(
  join(devRoot, 'index.html'),
  '<!doctype html><html><body><script type="module" src="./main.js"></script></body></html>',
);
writeFileSync(
  join(devRoot, 'main.js'),
  `import { scale } from 'virtual:joinbud/compute/accounting';
globalThis.joinbudScale = () => scale(2n, 3).then(String);
// What a component that imported the binding before an edit still holds.
globalThis.joinbudHeld ??= globalThis.joinbudScale;
`,
);

const engines = { chromium, firefox, webkit };
const wanted = (process.env.COMPUTE_BROWSERS ?? 'chromium').split(',') as (
  | keyof typeof engines
  | 'safari'
)[];
const bench = process.argv.includes('--bench');
const timings: Record<string, unknown> = {};
type Browser = Awaited<ReturnType<typeof chromium.launch>>;

// What the development server sent the page, reported when a wait times out.
const sent: string[] = [];
// Wait until the binding the page holds answers with `value`: a rebuild takes a few seconds.
async function answers(page: Awaited<ReturnType<Browser['newPage']>>, value: string) {
  const deadline = Date.now() + 180_000;
  let last = '';
  while (last !== value) {
    // A page that is reloading (Safari under Bun's development server) cannot answer yet.
    last = await page
      .evaluate(() => window.joinbudHeld().catch((e) => `rejected: ${e}`))
      .catch((e) => `no answer: ${e}`);
    if (last === value) return;
    if (Date.now() > deadline)
      throw new Error(
        `The page never answered ${value}; last answer ${last}; sent ${sent.join(' | ')}`,
      );
    await Bun.sleep(300);
  }
}

async function development(browser: Browser, engine: string) {
  const editable = variantCrate(`browser-hmr-${engine}`);
  const source = join(editable, 'src/lib.rs');
  const original = readFileSync(source, 'utf8');
  const dev = await createServer({
    root: devRoot,
    configFile: false,
    logLevel: 'silent',
    server: { host: '127.0.0.1', port: 0 },
    plugins: [joinbud({ compute: [editable] })],
  });
  await dev.listen();
  const send = dev.ws.send.bind(dev.ws) as (...args: unknown[]) => void;
  dev.ws.send = ((...args: unknown[]) => {
    sent.push(`${Date.now() % 1e6} ${JSON.stringify(args).slice(0, 300)}`);
    send(...args);
  }) as typeof dev.ws.send;
  try {
    const page = await browser.newPage();
    page.on('console', (m) => sent.push(`${Date.now() % 1e6} console ${m.text().slice(0, 300)}`));
    page.on('framenavigated', () => sent.push(`${Date.now() % 1e6} navigated`));
    await page.goto(dev.resolvedUrls?.local[0] ?? '');
    await page.waitForFunction(() => 'joinbudHeld' in window);
    assert.equal(await page.evaluate(() => window.joinbudHeld()), '6', engine);
    // An edit: the function the page already holds reaches the rebuilt module.
    writeFileSync(source, plusOne(original));
    await answers(page, '7');
    // A broken edit: the overlay says so, and the last good module keeps answering.
    writeFileSync(source, `${plusOne(original)}\nfn broken( {`);
    await page.waitForSelector('vite-error-overlay', { state: 'attached', timeout: 180_000 });
    assert.match(
      await page.evaluate(
        () => document.querySelector('vite-error-overlay')?.shadowRoot?.textContent ?? '',
      ),
      /Rust compute did not build; the previous version is still running/,
      engine,
    );
    assert.equal(await page.evaluate(() => window.joinbudHeld()), '7', engine);
    // Repaired: the newest code answers again, with no page reload in between.
    // The file watcher drops a second change to one file within 50 ms of the first, and on
    // Linux the failed edit is reported faster than that. No editor saves twice that fast.
    await Bun.sleep(200);
    writeFileSync(source, original);
    await answers(page, '6');
    await page.close();
    console.log(
      `compute in ${engine}, development server: edit, failed edit with overlay, repair pass`,
    );
  } finally {
    await dev.close();
  }
}

// Bun's development server, started as an application would: `bun index.html`, with the
// plugin named in bunfig.toml. A Rust edit reaches the function the page already holds.
async function bunDevelopment(browser: Browser, engine: string) {
  const editable = variantCrate(`browser-bun-${engine}`);
  const source = join(editable, 'src/lib.rs');
  const original = readFileSync(source, 'utf8');
  const app = join(root, `bun-dev-${engine}`);
  mkdirSync(join(app, 'node_modules/@joinbud'), { recursive: true });
  symlinkSync(resolve('packages/compute'), join(app, 'node_modules/@joinbud/compute'), 'dir');
  for (const file of ['index.html', 'main.js'])
    writeFileSync(join(app, file), readFileSync(join(devRoot, file)));
  writeFileSync(
    join(app, 'plugin.ts'),
    `import { joinbud } from ${JSON.stringify(resolve('packages/bun/src/index.ts'))};
export default joinbud({ compute: [${JSON.stringify(editable)}] });
`,
  );
  writeFileSync(join(app, 'bunfig.toml'), '[serve.static]\nplugins = ["./plugin.ts"]\n');
  const server = Bun.spawn([process.execPath, 'index.html', '--port', '0'], {
    cwd: app,
    stdout: 'pipe',
    stderr: 'pipe',
  });
  let output = '';
  const collect = async (stream: ReadableStream<Uint8Array>) => {
    for await (const chunk of stream) output += new TextDecoder().decode(chunk);
  };
  void collect(server.stdout);
  void collect(server.stderr);
  const said = async (pattern: RegExp) => {
    const deadline = Date.now() + 180_000;
    for (;;) {
      const match = pattern.exec(output);
      if (match) return match;
      if (Date.now() > deadline) throw new Error(`Bun never printed ${pattern}: ${output}`);
      await Bun.sleep(100);
    }
  };
  try {
    const url = (await said(/https?:\/\/localhost:\d+\/?/))[0];
    const page = await browser.newPage();
    sent.length = 0;
    page.on('pageerror', (e) => sent.push(`pageerror ${String(e).slice(0, 400)}`));
    page.on('console', (m) => sent.push(`console ${m.text().slice(0, 300)}`));
    await page.goto(url);
    await page.waitForFunction(() => 'joinbudHeld' in window, undefined, { timeout: 180_000 });
    await answers(page, '6');
    // Lost if the page is ever reloaded.
    await page.evaluate(() => {
      Object.assign(window, { joinbudSameDocument: true });
    });
    writeFileSync(source, plusOne(original));
    await answers(page, '7');
    // A broken edit is reported in the terminal, and the last good module keeps answering.
    writeFileSync(source, `${plusOne(original)}\nfn broken( {`);
    await said(/Rust compute did not build; the previous version is still running/);
    assert.equal(await page.evaluate(() => window.joinbudHeld()), '7', engine);
    await Bun.sleep(200);
    writeFileSync(source, original);
    await answers(page, '6').catch((error) => {
      throw new Error(`${error.message}\nBun printed: ${output}`);
    });
    // Under automation, Safari reports a script error for any page Bun's development server
    // serves, also one with no Joinbud code in it, and Bun then reloads the page on an update
    // instead of replacing the module. The new code still arrives; only the reload differs.
    if (engine !== 'safari')
      assert.equal(
        await page.evaluate(() => 'joinbudSameDocument' in window),
        true,
        `${engine}: the page was reloaded. Bun printed: ${output}`,
      );
    await page.close();
    console.log(
      `compute in ${engine}, Bun development server: edit, failed edit, repair pass${engine === 'safari' ? ' (with page reloads)' : ''}`,
    );
  } finally {
    server.kill();
  }
}

async function production(browser: Browser, engine: string) {
  for (const bundler of ['vite', 'bun']) {
    const dist = join(root, `dist-${bundler}`);
    // Requests for the compiled module, counted where every browser's show up: at the server.
    const modules: string[] = [];
    const server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch(request) {
        const path = new URL(request.url).pathname;
        if (path.endsWith('.wasm')) modules.push(path);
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
        `compute in ${engine}, ${bundler} build: server result reused, thread, worker and cancellation pass`,
      );
      if (bench) {
        // A fresh page for the first call, so nothing is compiled or cached yet in it.
        const fresh = await browser.newPage();
        await fresh.goto(`http://127.0.0.1:${server.port}/`);
        await fresh.waitForFunction(() => 'joinbudCompute' in window);
        const first = await fresh.evaluate(() => window.joinbudCompute.first());
        const calls = await fresh.evaluate(() => window.joinbudCompute.bench());
        await fresh.close();
        timings[`${engine} ${bundler}`] = {
          version: browser.version(),
          'first call ms': first,
          ...calls,
        };
        console.log(`${engine} ${bundler}:`, JSON.stringify({ first, ...calls }));
      }
    } finally {
      await server.stop(true);
    }
  }
}

// Safari itself, through the WebDriver server macOS ships. It needs "Allow remote automation"
// in Safari's Developer settings and Safari not already running. Only what the checks use of
// a page is provided; page errors and console output are not observed.
async function safari(): Promise<Browser> {
  const port = 4720 + Math.floor(Math.random() * 200);
  const driver = Bun.spawn(['/usr/bin/safaridriver', '-p', String(port)], { stdout: 'ignore' });
  const send = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const { value } = (await response.json()) as { value: Record<string, unknown> };
    if (value && typeof value === 'object' && 'error' in value)
      throw new Error(`Safari: ${value.error} ${value.message ?? ''}`);
    return value;
  };
  let session: Record<string, unknown> | undefined;
  for (let attempt = 0; !session; attempt++) {
    try {
      session = await send('POST', '/session', {
        capabilities: { alwaysMatch: { browserName: 'safari' } },
      });
    } catch (error) {
      // The driver takes a moment to listen; any other failure is Safari's answer.
      if (attempt > 50 || String(error).includes('Safari:')) {
        driver.kill();
        throw error;
      }
      await Bun.sleep(100);
    }
  }
  const at = `/session/${session.sessionId}`;
  await send('POST', `${at}/timeouts`, { script: 240_000 });
  const evaluate = async (work: unknown) => {
    const result = (await send('POST', `${at}/execute/async`, {
      script: `const done = arguments[0]; Promise.resolve().then(${String(work)}).then((value) => done({ value }), (error) => done({ error: String(error) }));`,
      args: [],
    })) as { value?: unknown; error?: string };
    if (result.error) throw new Error(result.error);
    return result.value;
  };
  const until = async (check: () => Promise<unknown>, what: string, timeout = 180_000) => {
    const deadline = Date.now() + timeout;
    while (!(await check())) {
      if (Date.now() > deadline) throw new Error(`Safari never showed ${what}`);
      await Bun.sleep(100);
    }
  };
  const page = {
    on() {},
    goto: (url: string) => send('POST', `${at}/url`, { url }),
    evaluate,
    waitForFunction: (work: unknown) => until(() => evaluate(work), String(work)),
    waitForSelector: (selector: string) =>
      until(
        () => evaluate(`() => Boolean(document.querySelector(${JSON.stringify(selector)}))`),
        selector,
      ),
    // One window for the whole run: leaving the page is what closing it comes to.
    close: () => send('POST', `${at}/url`, { url: 'about:blank' }),
  };
  return {
    newPage: async () => page,
    version: () => String((session.capabilities as Record<string, unknown>).browserVersion),
    async close() {
      await send('DELETE', at).catch(() => {});
      driver.kill();
    },
  } as unknown as Browser;
}

for (const engine of wanted) {
  if (engine !== 'safari' && !engines[engine]) throw new Error(`Unknown browser ${engine}`);
  const browser = await (engine === 'safari'
    ? safari()
    : engines[engine].launch(
        engine === 'chromium'
          ? {
              headless: true,
              channel: process.env.CHROME_PATH ? undefined : 'chrome',
              executablePath: process.env.CHROME_PATH,
            }
          : { headless: true },
      ));
  try {
    await production(browser, engine);
    await development(browser, engine);
    await bunDevelopment(browser, engine);
  } finally {
    await browser.close();
  }
}
if (bench) {
  mkdirSync('test-results', { recursive: true });
  writeFileSync(
    'test-results/compute-browser.json',
    `${JSON.stringify(
      {
        scenario: 'b-compute-browser/1',
        unit: 'microseconds per call, averaged over a loop; first call in milliseconds',
        platform: `${process.platform}-${process.arch}`,
        results: timings,
      },
      null,
      2,
    )}\n`,
  );
}
