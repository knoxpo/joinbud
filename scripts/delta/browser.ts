// Shared harness for the Delta adapter browser fixtures: a Vite server on the fixture folder,
// Chrome through Playwright, and a page with the fixture's global ready.
import assert from 'node:assert/strict';
import { chromium, type Page } from 'playwright-core';
import { createServer, type PluginOption } from 'vite';

export async function withFixture(
  root: string,
  global: string,
  run: (page: Page) => Promise<void>,
  plugins: PluginOption[] = [],
  define: Record<string, string> = {},
): Promise<void> {
  const server = await createServer({
    root,
    configFile: false,
    plugins,
    define,
    server: { host: '127.0.0.1', port: 0 },
    logLevel: 'warn',
    optimizeDeps: { force: true },
  });
  await server.listen();
  const address = server.httpServer?.address();
  assert(address && typeof address === 'object');
  const browser = await chromium.launch({
    headless: true,
    channel: process.env.CHROME_PATH ? undefined : 'chrome',
    executablePath: process.env.CHROME_PATH,
    args: ['--js-flags=--expose-gc'],
  });
  let failed = false;
  try {
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${address.port}`);
    await page.waitForFunction((name) => name in globalThis, global);
    await run(page);
    assert.deepEqual(errors, [], 'no uncaught page error');
  } catch (error) {
    failed = true;
    console.error(error);
  } finally {
    await browser.close();
    await server.close();
  }
  if (failed) process.exit(1);
}
