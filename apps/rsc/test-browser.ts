import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const build = Bun.spawnSync([process.execPath, 'run', 'build'], { cwd: import.meta.dir });
if (build.exitCode !== 0) throw new Error(build.stderr.toString());
const client = join(import.meta.dir, 'dist/client/assets'),
  assets = new Map<string, string>();
const marker = 'rsc-only-private-provider',
  live = ['rsc-only-live-signal', 'rsc-only-request-service'];
for (const name of await readdir(client)) {
  const file = join(client, name),
    text = await Bun.file(file).text();
  assert(!text.includes(marker), 'Server provider leaked into client build');
  for (const value of live) assert(!text.includes(value), `${value} leaked into client build`);
  assets.set(`/assets/${name}`, file);
}
const entry = join(import.meta.dir, 'dist/rsc/index.js');
assert(
  (await Bun.file(entry).text()).includes(marker),
  'Provider marker missing from the actual server build',
);
const { default: handler } = (await import(pathToFileURL(entry).href)) as {
  default: (request: Request) => Promise<Response>;
};
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  fetch(req) {
    const path = new URL(req.url).pathname,
      file = assets.get(path);
    if (file) return new Response(Bun.file(file));
    if (path === '/' || path === '/document.rsc' || path === '/leak.rsc') return handler(req);
    return new Response(null, { status: 404 });
  },
});
try {
  for (const kind of ['signal', 'service']) {
    const rejected = await fetch(`${server.url.origin}/leak.rsc?kind=${kind}`, {
      headers: { cookie: 'rsc-test-user=sam' },
    });
    const diagnostic = await rejected.text();
    assert.equal(rejected.status, 500, `${kind} crossed the client boundary: ${diagnostic}`);
    assert.match(diagnostic, /Client Component|plain objects|cannot be passed/i);
    for (const value of live) assert(!diagnostic.includes(value), diagnostic);
  }
  const browser = await chromium.launch({
    channel: process.env.CHROME_PATH ? undefined : 'chrome',
    executablePath: process.env.CHROME_PATH,
  });
  try {
    const page = await browser.newPage(),
      errors: string[] = [],
      flights: string[] = [];
    page.on('pageerror', (error) => {
      errors.push(error.message);
      console.error(error.message);
    });
    page.on('response', (res) => {
      if (res.url().includes('/document.rsc')) flights.push(res.headers()['content-type'] ?? '');
    });
    for (const path of ['/', '/document.rsc'])
      assert.equal((await page.request.get(server.url.origin + path)).status(), 403);
    await page
      .context()
      .addCookies([{ name: 'rsc-test-user', value: 'sam', url: server.url.origin }]);
    const raw = await page.request.get(`${server.url.origin}/document.rsc`);
    assert.match(raw.headers()['content-type'] ?? '', /^text\/x-component/);
    const body = await raw.text();
    assert(body.includes('sam 1') && !body.includes(marker));
    const doc = await page.goto(server.url.href);
    const html = await doc?.text();
    assert(html?.includes('sam 1') && !html.includes(marker));
    await page
      .waitForFunction(() => document.documentElement.dataset.flight === 'ready', undefined, {
        timeout: 7000,
      })
      .catch(async (error) => {
        throw new Error(
          `RSC boot: ${JSON.stringify({ errors, flights, html: await page.content() })}`,
          { cause: error },
        );
      });
    const draft = page.getByLabel('Draft'),
      latest = page.getByLabel('Server revision');
    await page.getByRole('button', { name: 'Refresh from server' }).click();
    await page
      .waitForFunction(() => document.querySelector('input')?.value === 'sam 2', undefined, {
        timeout: 7000,
      })
      .catch(async (error) => {
        throw new Error(
          'RSC pristine refresh: ' +
            JSON.stringify({ errors, flights, html: await page.content() }),
          { cause: error },
        );
      });
    await draft.fill('local draft');
    await page.getByRole('button', { name: 'Refresh from server' }).click();
    await page.waitForFunction(() => document.querySelector('output')?.textContent === 'sam 3');
    assert.equal(await draft.inputValue(), 'local draft');
    assert.equal(await latest.textContent(), 'sam 3');
    await page.getByRole('button', { name: 'Use latest revision' }).click();
    assert.equal(await draft.inputValue(), 'sam 3');
    assert.equal(flights.length, 3);
    assert(flights.every((type) => type.startsWith('text/x-component')));
    assert.deepEqual(errors, []);
    console.log(
      'RSC browser',
      browser.version(),
      'verified three Flight responses, guarded HTML/Flight, pristine and dirty refresh, reset, live signal/service boundary rejection and server-only asset isolation',
    );
  } finally {
    await browser.close();
  }
} finally {
  await server.stop(true);
}
