import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import type { Probe } from '../apps/ownership/src/feature';

interface OwnershipFixture {
  firstLog: Probe;
  secondLog: Probe;
  unmountFirst(): void;
}
declare global {
  interface Window {
    joinbudFixture: OwnershipFixture;
  }
}

// The development renderer is essential here. Production React omits the replay.
const server = await createServer({
  root: resolve('apps/ownership'),
  server: { host: '127.0.0.1', port: 0 },
  logLevel: 'warn',
});
try {
  await server.listen();
  const address = server.httpServer?.address();
  assert(address && typeof address === 'object');
  const browser = await chromium.launch({
    headless: true,
    channel: process.env.CHROME_PATH ? undefined : 'chrome',
    executablePath: process.env.CHROME_PATH,
  });
  try {
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${address.port}`);
    const first = page.locator('#first'),
      second = page.locator('#second');
    await first.getByText('Count 1', { exact: true }).waitFor();
    await page.waitForFunction(
      () =>
        window.joinbudFixture.firstLog.activated >= 2 &&
        window.joinbudFixture.secondLog.activated >= 2,
    );
    const before = await page.evaluate(() => ({ ...window.joinbudFixture.firstLog }));
    assert.equal(before.activated - before.stopped, 1);
    assert.equal(before.disposed, 0);
    await first.getByRole('button', { name: 'Increment' }).click();
    await first.getByText('Count 2', { exact: true }).waitFor();
    await second.getByText('Count 1', { exact: true }).waitFor();
    assert.equal(
      await page.evaluate(() => window.joinbudFixture.firstLog.intermediateCalls),
      before.intermediateCalls,
    );
    await first.getByRole('button', { name: 'Change label' }).click();
    await first.getByText('Updated 2', { exact: true }).waitFor();
    await first.getByRole('button', { name: 'Open draft' }).click();
    await first.getByText('Waiting for draft', { exact: true }).waitFor();
    await first.getByRole('button', { name: 'Leave draft' }).click();
    assert.equal(await page.evaluate(() => window.joinbudFixture.firstLog.lazyActivated), 0);
    await first.getByRole('button', { name: 'Replace owner' }).click();
    await first.getByText('Count 1', { exact: true }).waitFor();
    await page.waitForFunction(() => window.joinbudFixture.firstLog.disposed === 1);
    await page.evaluate(() => window.joinbudFixture.unmountFirst());
    await page.waitForFunction(() => window.joinbudFixture.firstLog.disposed === 2);
    const result = await page.evaluate(() => ({
      first: window.joinbudFixture.firstLog,
      second: window.joinbudFixture.secondLog,
    }));
    assert.equal(result.first.activated, result.first.stopped);
    assert.equal(result.second.activated - result.second.stopped, 1);
    assert.equal(result.second.disposed, 0);
    assert.deepEqual(errors, []);
    console.log(
      'Chrome ' +
        browser.version() +
        ' verified Strict Mode replay, leaf-only update, abandoned first resolution, keyed replacement and independent roots.',
      result,
    );
  } finally {
    await browser.close();
  }
} finally {
  await server.close();
}
