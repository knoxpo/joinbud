import assert from 'node:assert/strict';
import { join } from 'node:path';
import { createHydrationRegistry, createTransferWriter } from '@joinbud/ssr';
import { createRequestScope, renderRequestStream } from '@joinbud/ssr/server';
import { chromium } from 'playwright-core';
import { Content, openLive, revision, schema, scopeId } from './src/shared';

const build = Bun.spawnSync([process.execPath, 'run', 'build'], { cwd: import.meta.dir });
if (build.exitCode !== 0) throw new Error(build.stderr.toString());
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(request) {
    const path = new URL(request.url).pathname;
    if (path === '/client.js')
      return new Response(Bun.file(join(import.meta.dir, 'dist/client.js')));
    if (path !== '/') return new Response(null, { status: 404 });
    const owner = createRequestScope(request.signal),
      writer = createTransferWriter(schema, 'request-1');
    writer.capture(scopeId, revision, 7);
    const payload = writer.seal(['early', 'late']),
      registry = createHydrationRegistry(schema);
    const snapshot = registry.open('request-1', payload);
    owner.signal.addEventListener('abort', () => registry.dispose(), { once: true });
    const element = (
      <html lang="en">
        <head>
          <title>Joinbud streamed hydration</title>
        </head>
        <body>
          <div id="root">
            <Content state={{ snapshot, live: openLive(snapshot) }} />
          </div>
          <script id="snapshot" type="application/json">
            {payload}
          </script>
          <script type="module" src="/client.js"></script>
        </body>
      </html>
    );
    return new Response(await renderRequestStream(owner, element), {
      headers: {
        'content-type': 'text/html;charset=utf-8',
        'content-security-policy': "default-src 'none'; script-src 'self'; connect-src 'self'",
      },
    });
  },
});
try {
  const browser = await chromium.launch({
    channel: process.env.CHROME_PATH ? undefined : 'chrome',
    executablePath: process.env.CHROME_PATH,
  });
  try {
    const page = await browser.newPage(),
      errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const gate = Promise.withResolvers<void>();
    await page.route('**/client.js', async (route) => {
      await gate.promise;
      await route.continue();
    });
    await page.goto(server.url.href, { waitUntil: 'commit' });
    const early = page.locator('#early'),
      late = page.locator('#late');
    await late.waitFor();
    assert.equal(await early.textContent(), '7');
    assert.equal(await late.textContent(), '7');
    const originalLate = await late.elementHandle();
    assert(originalLate);
    gate.resolve();
    await page.waitForFunction(() => document.documentElement.dataset.early === 'hydrated');
    await page.getByRole('button', { name: 'Edit revision' }).click();
    assert.equal(await early.textContent(), '8');
    assert.equal(await late.textContent(), '7');
    assert.equal(await page.locator('html').getAttribute('data-pending'), '1');
    await page.getByRole('button', { name: 'Hydrate delayed boundary' }).click();
    await page.waitForFunction(
      () =>
        document.documentElement.dataset.late === 'hydrated' &&
        document.getElementById('late')?.textContent === '8',
    );
    assert(await originalLate.evaluate((el) => document.getElementById('late') === el));
    const reads = JSON.parse(
      (await page.locator('html').getAttribute('data-reads')) ?? 'null',
    ) as Record<string, number[]>;
    assert(
      reads.early.length &&
        reads.late.length &&
        [...reads.early, ...reads.late].every((value) => value === 7),
    );
    assert.equal(await page.locator('html').getAttribute('data-pending'), '0');
    assert.deepEqual(errors, []);
    console.log(
      'Delayed hydration browser',
      browser.version(),
      'verified two boundaries, retained server DOM identity, frozen initial revision 7 after live edit to 8, zero pending snapshots or recoverable errors',
    );
  } finally {
    await browser.close();
  }
} finally {
  await server.stop(true);
}
