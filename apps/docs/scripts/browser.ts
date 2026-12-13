import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, type Page } from 'playwright-core';
import { createServer, preview } from 'vite';
import { galleryAdditions, galleryCount } from './figures';
import { docsDir, root } from './program';

const guide = join(docsDir, 'content/architecture.md');
const tsdoc = join(root, 'packages/signals/src/graph.ts');
const tsdocLine = 'Registers an observer for subsequent changes.';

/** Restore edited sources, then rebuild the declarations and reference data derived from them. */
function restoreDerived() {
  for (const [cwd, ...cmd] of [
    [join(root, 'packages/signals'), 'run', 'build'],
    [docsDir, 'scripts/generate.ts', '--live'],
  ]) {
    const result = Bun.spawnSync([process.execPath, ...cmd], { cwd, stderr: 'inherit' });
    if (result.exitCode !== 0) throw new Error(`Could not restore ${cwd}`);
  }
}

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

    // A-52: the dev server picks up a guide edit and a package TSDoc edit without a restart.
    const devErrors: string[] = [];
    const originals = new Map([guide, tsdoc].map((path) => [path, readFileSync(path)]));
    const dev = await createServer({
      configFile: join(docsDir, 'vite.config.ts'),
      server: { port: 0, host: '127.0.0.1', open: false },
    });
    try {
      await dev.listen();
      const devAddress = dev.httpServer?.address();
      assert.ok(devAddress && typeof devAddress === 'object');
      const base = `http://127.0.0.1:${devAddress.port}`;
      const guidePage = await browser.newPage();
      const apiPage = await browser.newPage();
      for (const live of [guidePage, apiPage])
        live.on('pageerror', (e) => devErrors.push(e.message));
      await guidePage.goto(`${base}/docs/guides/architecture`);
      await guidePage.getByRole('heading', { name: 'Architecture diagrams' }).waitFor();
      await apiPage.goto(`${base}/docs/api/signals/ReadonlySignal`);
      await apiPage.getByRole('cell', { name: /Registers an observer/ }).waitFor();
      const marker = `Live refresh ${Date.now()}`;
      const shows = (live: Page, text: string, visible = true) =>
        live.waitForFunction(
          ([wanted, present]) => (document.body.textContent ?? '').includes(wanted) === present,
          [text, visible] as const,
          { timeout: 60_000 },
        );
      const source = (path: string) => originals.get(path)?.toString() ?? '';
      await writeFile(guide, `${source(guide).trimEnd()}\n\n${marker} guide paragraph.\n`);
      await writeFile(tsdoc, source(tsdoc).replace(tsdocLine, `${tsdocLine} ${marker} TSDoc.`));
      await shows(guidePage, `${marker} guide paragraph.`);
      await shows(apiPage, `${marker} TSDoc.`);
      for (const [path, bytes] of originals) await writeFile(path, bytes);
      await shows(guidePage, marker, false);
      await shows(apiPage, marker, false);
      assert.ok(await apiPage.getByRole('cell', { name: /Registers an observer/ }).isVisible());
    } finally {
      await dev.close();
      for (const [path, bytes] of originals)
        if (!(await readFile(path)).equals(bytes)) await writeFile(path, bytes);
      restoreDerived();
    }
    assert.deepEqual(devErrors, []);
    console.log(
      'Vite dev server refreshed an edited guide and an edited package TSDoc comment without a restart.',
    );
  } finally {
    await browser.close();
  }
} finally {
  await server.close();
}
