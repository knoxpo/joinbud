// Smoke test of the Delta example apps in Chrome: each serves through Vite, then an edit,
// an added line and the derived totals are checked in the rendered page.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const browser = await chromium.launch({
  headless: true,
  channel: process.env.CHROME_PATH ? undefined : 'chrome',
  executablePath: process.env.CHROME_PATH,
});
let failed = false;
try {
  for (const app of ['delta-react-invoice', 'delta-angular-invoice']) {
    const server = await createServer({
      root: resolve(import.meta.dir, '../../apps', app),
      server: { host: '127.0.0.1', port: 0 },
      logLevel: 'warn',
      optimizeDeps: { force: true },
    });
    await server.listen();
    try {
      const address = server.httpServer?.address();
      assert(address && typeof address === 'object');
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(`http://127.0.0.1:${address.port}`);
      const text = async (selector: string) => (await page.locator(selector).textContent()) ?? '';
      await page.waitForSelector('#total');
      assert.match(await text('#subtotal'), /7,110\.00/, `${app}: initial subtotal`);
      assert.match(await text('#total'), /8,389\.80/, `${app}: initial total`);
      await page.fill('[aria-label="Quantity of Thread spool"]', '40');
      await page.waitForFunction(() =>
        document.querySelector('#subtotal')?.textContent?.includes('7,360.00'),
      );
      assert.match(await text('#total'), /8,684\.80/, `${app}: total after an edit`);
      await page.click('#add');
      await page.waitForFunction(() =>
        document.querySelector('#subtotal')?.textContent?.includes('7,460.00'),
      );
      assert.equal(await page.locator('#largest li').count(), 3, `${app}: top three lines`);
      assert.match(
        await text('#largest li:first-child'),
        /Cotton fabric/,
        `${app}: largest line first`,
      );
      await page.fill('[aria-label="Customer"]', 'Globex');
      await page.waitForFunction(() =>
        document.querySelector('h1')?.textContent?.includes('Globex'),
      );
      assert.deepEqual(errors, [], `${app}: no page error`);
      console.log(`${app}: example smoke test passed`);
      await page.close();
    } finally {
      await server.close();
    }
  }
} catch (error) {
  failed = true;
  console.error(error);
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
