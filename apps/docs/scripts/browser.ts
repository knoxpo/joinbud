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
    await page.goto(`http://127.0.0.1:${address.port}/`);
    await page.getByRole('heading', { name: /Fine-grained React/, level: 1 }).waitFor();
    assert.ok((await page.locator('.jb-window pre span[style]').count()) > 1);
    await page.getByRole('link', { name: 'Read the docs' }).click();
    await page.getByRole('heading', { name: 'Joinbud documentation', level: 1 }).waitFor();
    assert.match(page.url(), /\/docs$/);
    const sidebar = page.locator('#nd-sidebar');
    for (const group of ['Getting started', 'Concepts', 'API reference', 'Project records'])
      assert.ok(await sidebar.getByText(group, { exact: true }).first().isVisible(), group);
    const openSearch = async (query: string) => {
      await page
        .getByRole('button', { name: /search/i })
        .first()
        .click();
      const input = page.getByRole('dialog').getByRole('combobox');
      await input.fill(query);
      return page.getByRole('dialog');
    };
    let dialog = await openSearch('subscrib');
    await dialog
      .getByRole('option')
      .filter({ hasText: /signalsReadonlySignal$/ })
      .first()
      .click();
    await page.getByRole('heading', { name: 'ReadonlySignal', level: 1 }).waitFor();
    assert.ok(await page.getByRole('cell', { name: /Registers an observer/ }).isVisible());
    assert.ok((await page.locator('pre span[style]').count()) > 1);
    await page.getByRole('button', { name: 'Copy Text' }).first().click();
    await page.getByRole('button', { name: 'Copied Text' }).first().waitFor();
    assert.equal(
      (await page.evaluate(() => navigator.clipboard.readText())).trim(),
      (await page.locator('pre code').first().textContent())?.trim(),
    );
    await page.locator('#nd-page').getByRole('link', { name: 'counter' }).click();
    await page.getByRole('heading', { name: 'counter', level: 1 }).waitFor();
    await page.reload();
    await page.getByRole('heading', { name: 'counter', level: 1 }).waitFor();
    assert.ok((await page.locator('pre').first().textContent())?.includes('unsubscribe()'));
    dialog = await openSearch('thereisnosuchsymbol');
    await dialog.getByText('No matching pages.').waitFor();
    await page.keyboard.press('Escape');
    // An authored guide embeds checked example source and links between pages in the client.
    await page.goto(`http://127.0.0.1:${address.port}/docs/signals`);
    await page.getByRole('heading', { level: 1 }).waitFor();
    assert.ok((await page.locator('#nd-page pre.shiki').count()) > 0);
    await page.getByRole('button', { name: 'Toggle Theme' }).first().click();
    await page.waitForFunction(() => document.documentElement.classList.contains('dark'));
    dialog = await openSearch('Architecture diagrams');
    await dialog
      .getByRole('option')
      .filter({ hasText: /ConceptsArchitecture diagrams$/ })
      .first()
      .click();
    await page.getByRole('heading', { name: 'Build-time and runtime separation' }).waitFor();
    await page.waitForFunction(
      (count) =>
        Array.from(document.querySelectorAll<HTMLImageElement>('#nd-page img')).length === count &&
        Array.from(document.querySelectorAll<HTMLImageElement>('#nd-page img')).every(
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
      `Chrome ${browser.version()} passed the Fumadocs layout, sidebar groups, search dialog, direct reload, highlighting, copy, theme toggle and all 18 loaded architecture diagrams.`,
    );
  } finally {
    await browser.close();
  }
} finally {
  await server.close();
}
