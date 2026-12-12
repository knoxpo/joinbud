import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

const server = await preview({ preview: { port: 0, host: '127.0.0.1', open: false } });
try {
  const address = server.httpServer.address();
  assert.ok(address && typeof address === 'object');
  const browser = await chromium.launch({
    channel: process.env.CHROME_PATH ? undefined : 'chrome',
    executablePath: process.env.CHROME_PATH,
    headless: true,
  });
  try {
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${address.port}/docs`);
    await page.getByRole('heading', { name: 'Joinbud documentation' }).waitFor();
    const search = page.getByRole('searchbox');
    await search.fill('subscrib');
    await page.getByRole('link', { name: 'ReadonlySignal', exact: true }).click();
    await page.getByRole('heading', { name: 'ReadonlySignal' }).waitFor();
    assert.ok(await page.getByRole('cell', { name: /Registers an observer/ }).isVisible());
    assert.ok((await page.locator('pre span[style]').count()) > 1);
    await page.locator('article').getByRole('link', { name: 'counter' }).click();
    await page.getByRole('heading', { name: 'counter' }).waitFor();
    await page.reload();
    await page.getByRole('heading', { name: 'counter' }).waitFor();
    assert.ok((await page.locator('pre').textContent())?.includes('unsubscribe()'));
    await search.fill('thereisnosuchsymbol');
    await page.getByText('No matching pages.').waitFor();
    assert.deepEqual(errors, []);
    console.log(
      `Chrome ${browser.version()} passed navigation, direct reload, highlighting and positive/negative docs search.`,
    );
  } finally {
    await browser.close();
  }
} finally {
  await server.close();
}
