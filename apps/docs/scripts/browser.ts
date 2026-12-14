import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { preview } from 'vite';
import { galleryAdditions, galleryCount } from './figures';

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
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto(`http://127.0.0.1:${address.port}/docs`);
    await page.getByRole('heading', { name: 'Joinbud documentation' }).waitFor();
    const search = page.getByRole('searchbox');
    await search.fill('subscrib');
    await page.getByRole('link', { name: 'ReadonlySignal', exact: true }).click();
    await page.getByRole('heading', { name: 'ReadonlySignal' }).waitFor();
    assert.ok(await page.getByRole('cell', { name: /Registers an observer/ }).isVisible());
    assert.ok((await page.locator('pre span[style]').count()) > 1);
    await page.getByRole('button', { name: 'Copy code' }).click();
    await page.getByText('Copied', { exact: true }).waitFor();
    assert.equal(
      await page.evaluate(() => navigator.clipboard.readText()),
      await page.locator('pre code').textContent(),
    );
    await page.locator('article').getByRole('link', { name: 'counter' }).click();
    await page.getByRole('heading', { name: 'counter' }).waitFor();
    await page.reload();
    await page.getByRole('heading', { name: 'counter' }).waitFor();
    assert.ok((await page.locator('pre').textContent())?.includes('unsubscribe()'));
    await search.fill('thereisnosuchsymbol');
    await page.getByText('No matching pages.').waitFor();
    await search.fill('Architecture diagrams');
    await page
      .getByRole('navigation', { name: 'Documentation' })
      .getByRole('link', { name: 'Architecture diagrams', exact: true })
      .click();
    await page.getByRole('heading', { name: 'Build-time and runtime separation' }).waitFor();
    await page.waitForFunction(
      (count) =>
        Array.from(document.querySelectorAll<HTMLImageElement>('article img')).length === count &&
        Array.from(document.querySelectorAll<HTMLImageElement>('article img')).every(
          (img) => img.complete && img.naturalWidth > 0 && Boolean(img.alt),
        ),
      galleryCount,
    );
    for (const title of galleryAdditions) {
      const heading = page.getByRole('heading', { name: title, exact: true });
      await heading.scrollIntoViewIfNeeded();
      const image = page.getByRole('img', { name: title, exact: true });
      await image.scrollIntoViewIfNeeded();
      assert.ok(await image.isVisible());
      const target = await image.evaluate((node: HTMLImageElement) => node.currentSrc);
      const svg = await page.request.get(target);
      assert.ok(svg.ok());
      assert.match(await svg.text(), new RegExp(`<title[^>]*>${title}</title>`));
    }
    assert.deepEqual(errors, []);
    console.log(
      `Chrome ${browser.version()} passed navigation, direct reload, highlighting, positive/negative docs search and all 18 loaded architecture diagrams.`,
    );
  } finally {
    await browser.close();
  }
} finally {
  await server.close();
}
