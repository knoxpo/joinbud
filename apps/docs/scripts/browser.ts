import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, type Page } from 'playwright-core';
import { createServer, preview } from 'vite';
import type { ReferencePage } from '../src/model';
import { galleryAdditions, galleryCount } from './figures';
import { docsDir, root } from './program';

const guide = join(docsDir, 'content/architecture.md');
const tsdoc = join(root, 'packages/delta/src/graph.ts');
const tsdocLine = 'Observe changed values after the outermost batch.';

/** Restore edited sources, then rebuild the declarations and reference data derived from them. */
function restoreDerived() {
  for (const [cwd, ...cmd] of [
    [join(root, 'packages/delta'), 'run', 'build'],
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
    const loaded: string[] = [];
    page.on('request', (request) => loaded.push(new URL(request.url()).pathname));
    await page.goto(`http://127.0.0.1:${address.port}/`);
    await page
      .getByRole('heading', { name: /One TypeScript stack\. Web and native\./, level: 1 })
      .waitFor();
    // The playground's code listing is highlighted.
    assert.ok((await page.locator('#playground pre.jb-listing .jb-tok-keyword').count()) > 1);
    // The home page presents every module of the docs, and each links to its guides.
    for (const [name, href] of [
      ['framework', '/docs'],
      ['cli', '/docs/cli'],
      ['native', '/docs/native'],
      ['delta', '/docs/delta'],
      ['gate', '/docs/gate'],
      ['plugins', '/docs/plugins'],
    ])
      assert.equal(
        await page
          .getByRole('region', { name: `joinbud ${name}`, exact: true })
          .getByRole('link', { name: /docs →$/ })
          .getAttribute('href'),
        href,
      );
    // The install box has a tab per package manager, and copies the chosen command.
    const managers = page.getByRole('tablist', { name: 'Package manager' }).first();
    await managers.getByRole('tab', { name: 'Yarn' }).click();
    await page
      .getByRole('button', { name: 'Copy install command: yarn global add @joinbud/cli' })
      .first()
      .click();
    assert.equal(
      await page.evaluate(() => navigator.clipboard.readText()),
      'yarn global add @joinbud/cli',
    );
    await managers.getByRole('tab', { name: 'npm', exact: true }).click();
    await page.getByRole('link', { name: 'Docs', exact: true }).first().click();
    await page.getByRole('heading', { name: 'Introduction', level: 1 }).waitFor();
    assert.match(page.url(), /\/docs$/);
    // The logo returns home; each header tab shows only its own sidebar.
    assert.equal(
      await page.locator('header a[href="/"]').first().count(),
      1,
      'The Joinbud logo links to the home page',
    );
    // While the logo is hovered its mark plays one sequence after another; then it comes to rest.
    const mark = page.locator('header a[href="/"] .jb-mark').first();
    await mark.hover();
    for (const sequence of ['[data-play="1"]', ':not([data-play="1"])[data-play]'])
      await page.locator(`header a[href="/"] .jb-mark${sequence}`).first().waitFor();
    await page.mouse.move(640, 600);
    await page.waitForTimeout(1300);
    assert.equal(await mark.getAttribute('data-play'), null, 'The logo rests after the pointer');
    const sidebar = page.locator('#nd-sidebar');
    for (const group of ['Getting started', 'Concepts'])
      assert.ok(await sidebar.getByText(group, { exact: true }).first().isVisible(), group);
    assert.equal(await sidebar.getByText('@joinbud/delta', { exact: true }).count(), 0);
    // One header row: section links, the current one marked, and the version badge.
    const sections = page.getByRole('navigation', { name: 'Sections' });
    for (const tab of ['Docs', 'Reference', 'Examples', 'Changelog', 'Contributing'])
      assert.ok(await sections.getByRole('link', { name: tab, exact: true }).isVisible(), tab);
    assert.equal(await page.getByRole('link', { name: 'Project records' }).count(), 0);
    assert.equal(
      await sections.getByRole('link', { name: 'Docs', exact: true }).getAttribute('aria-current'),
      'page',
    );
    // Every page ends with the copyright and the version.
    await page
      .locator('#nd-page footer')
      .filter({ hasText: /© \d{4} Knoxpo.*v\d+\.\d+/ })
      .waitFor();
    // The header border runs edge to edge, past the page grid.
    const header = await page.locator('#nd-subnav').boundingBox();
    assert.equal(header?.x, 0, 'The docs header starts at the window edge');
    assert.equal(header?.width, page.viewportSize()?.width, 'The docs header spans the window');
    await page
      .locator('#nd-subnav')
      .getByRole('link', { name: /^v\d+\.\d+\.\d+$/ })
      .click();
    await page.getByRole('heading', { name: 'Changelog', level: 1 }).waitFor();
    assert.ok(await page.getByRole('heading', { name: 'Unreleased', level: 2 }).isVisible());
    await sections.getByRole('link', { name: 'Reference', exact: true }).click();
    await page.getByRole('heading', { name: 'API reference', level: 1 }).waitFor();
    assert.match(page.url(), /\/docs\/api$/);
    assert.equal(
      await sections
        .getByRole('link', { name: 'Reference', exact: true })
        .getAttribute('aria-current'),
      'page',
    );
    // Groups start collapsed; only the one holding the current page is open.
    await page.goto(`http://127.0.0.1:${address.port}/docs/examples/observable`);
    await page.getByRole('heading', { name: 'Observable', level: 1 }).waitFor();
    assert.ok(await sidebar.getByRole('link', { name: 'Reactivity', exact: true }).isVisible());
    assert.equal(
      await sidebar.getByRole('link', { name: 'Injectors and services' }).isVisible(),
      false,
      'Groups other than the current one start collapsed',
    );
    // Install commands come in npm, pnpm, Yarn and Bun tabs, and the reader's pick follows them.
    await page.goto(`http://127.0.0.1:${address.port}/docs/installation`);
    await page.getByRole('heading', { name: 'Installation', level: 1 }).waitFor();
    await page.getByRole('tab', { name: 'pnpm' }).first().click();
    await page.getByText('pnpm add -g @joinbud/cli').waitFor();
    // Every page hands itself to an assistant: its Markdown is copied, and the chat links name it.
    await page.getByRole('button', { name: 'Copy as Markdown' }).click();
    await page.getByRole('button', { name: 'Copied' }).waitFor();
    assert.match(await page.evaluate(() => navigator.clipboard.readText()), /^# Installation\n/);
    const ask = await page.getByRole('link', { name: 'Ask Claude' }).getAttribute('href');
    assert.ok(
      decodeURIComponent(ask ?? '').includes(
        `http://127.0.0.1:${address.port}/docs/installation.md`,
      ),
    );
    const llms = await page.request.get(`http://127.0.0.1:${address.port}/llms.txt`);
    assert.match(await llms.text(), /^# Joinbud\n/);
    await page.getByRole('link', { name: 'VS Code', exact: true }).first().click();
    await page.getByRole('heading', { name: 'VS Code', level: 1 }).waitFor();
    await page.goto(`http://127.0.0.1:${address.port}/docs/installation`);
    await page.getByText('pnpm add @joinbud/delta @joinbud/di @joinbud/react').waitFor();
    // Concepts with their own pages open as folders: only the current concept is expanded,
    // and its lifecycle diagrams are drawn.
    await page.goto(`http://127.0.0.1:${address.port}/docs/routing/navigation-lifecycle`);
    await page.getByRole('heading', { name: 'Navigation lifecycle', level: 1 }).waitFor();
    assert.ok(await sidebar.getByRole('link', { name: 'Guards', exact: true }).isVisible());
    assert.equal(
      await sidebar.getByRole('link', { name: 'Writable signals' }).isVisible(),
      false,
      'Other concepts stay collapsed',
    );
    assert.ok(
      (await page.locator('article img[src*="figure-"]').count()) >= 2,
      'Lifecycle diagrams',
    );
    // A new page starts at the top, and Back returns to where the reader was.
    await page.evaluate(() => window.scrollTo(0, 1500));
    await sidebar.getByRole('link', { name: 'Forms', exact: true }).click();
    await page.getByRole('heading', { name: 'Forms', level: 1 }).waitFor();
    assert.equal(await page.evaluate(() => window.scrollY), 0, 'Navigation resets the scroll');
    await page.goBack();
    await page.getByRole('heading', { name: 'Navigation lifecycle', level: 1 }).waitFor();
    await page.waitForFunction(() => window.scrollY === 1500);
    await page.goForward();
    await page.getByRole('heading', { name: 'Forms', level: 1 }).waitFor();
    assert.ok(await sidebar.getByRole('link', { name: 'Variants' }).isVisible());
    // On a phone, a wide table scrolls inside its frame; the page itself never scrolls sideways.
    const phone = await browser.newPage({ viewport: { width: 375, height: 812 } });
    await phone.goto(`http://127.0.0.1:${address.port}/docs/rendering`);
    await phone.locator('.jb-table-scroll').first().waitFor();
    const widths = await phone.evaluate(() => {
      const frame = document.querySelector('.jb-table-scroll') as HTMLElement;
      return {
        page: document.documentElement.scrollWidth,
        frame: frame.clientWidth,
        table: frame.scrollWidth,
        overflow: getComputedStyle(frame).overflowX,
      };
    });
    assert.equal(widths.page, 375);
    assert.equal(widths.overflow, 'auto');
    assert.ok(widths.table > widths.frame, 'the wide table scrolls inside its frame');
    await phone.close();
    // Every illustration works on a phone: demos load, nothing throws and no page runs wide.
    const { pages: published }: { pages: ReferencePage[] } = await page.request
      .get(`http://127.0.0.1:${address.port}/reference.json`)
      .then((response) => response.json());
    const illustrated = published.filter((entry) => entry.html?.includes('<!--jb-block:'));
    const shown = new Set<string>();
    await Promise.all(
      Array.from({ length: 4 }, async () => {
        for (let next = illustrated.pop(); next; next = illustrated.pop()) {
          // A fresh tab per page: a reused tab keeps the memory of the pages before it until
          // Chrome collects it.
          const small = await browser.newPage({ viewport: { width: 375, height: 812 } });
          small.on('pageerror', (error) => errors.push(`${small.url()}: ${error.message}`));
          await small.goto(`http://127.0.0.1:${address.port}${next.url}`);
          await small.locator('.jb-figure').first().waitFor();
          await small.waitForFunction(
            () => !document.body.textContent?.includes('Loading the demo…'),
          );
          assert.equal(await small.getByText('This demo could not be loaded').count(), 0, next.url);
          assert.equal(
            await small.evaluate(() => document.documentElement.scrollWidth),
            375,
            `${next.url} scrolls sideways`,
          );
          for (const name of await small
            .locator('[data-demo]')
            .evaluateAll((figures) => figures.map((figure) => figure.getAttribute('data-demo'))))
            if (name) shown.add(name);
          await small.close();
        }
      }),
    );
    const demos = readdirSync(join(docsDir, 'src/demos'))
      .filter((name) => name.endsWith('.tsx'))
      .map((name) => name.replace('.tsx', ''));
    assert.deepEqual([...shown].sort(), demos.sort(), 'Every demo is shown on a page');
    // A demo runs the real engine: a stronger source outranks a weaker one, a denial beats all.
    await page.goto(`http://127.0.0.1:${address.port}/docs/gate/authority`);
    const authority = page.locator('[data-demo="gate-authority"]');
    await authority.getByText('reason: tenant', { exact: true }).waitFor();
    // Every Gate guide has an icon in the sidebar, set in src/icons.tsx.
    const guides = sidebar.locator('a[href^="/docs/gate"]');
    assert.ok((await guides.count()) > 30);
    assert.deepEqual(await guides.filter({ hasNot: page.locator('svg') }).allTextContents(), []);
    await authority.getByRole('group', { name: 'Project enforces' }).getByText('modern').click();
    await authority.getByText('reason: enforced', { exact: true }).waitFor();
    await authority.getByRole('switch', { name: 'Kill switch' }).click();
    await authority.getByText('reason: kill-switch', { exact: true }).waitFor();
    // Choosing a part of a layers block explains it and links to its guide.
    await page.goto(`http://127.0.0.1:${address.port}/docs/gate`);
    await page.getByRole('button', { name: 'Labs', exact: true }).click();
    await page.locator('.jb-figure').getByRole('link', { name: 'Read the guide' }).click();
    await page.getByRole('heading', { name: 'Labs', level: 1 }).waitFor();
    // The Docs section has a module per product, picked from a sidebar menu.
    await page.goto(`http://127.0.0.1:${address.port}/docs/signals`);
    await page.getByRole('heading', { name: 'Signals', level: 1 }).waitFor();
    await sidebar.getByRole('button', { name: /^Framework/ }).click();
    await page.getByRole('link', { name: /^Plugins/ }).click();
    await page.getByRole('heading', { name: 'Plugins', level: 1 }).waitFor();
    assert.ok(
      await page.getByRole('heading', { name: 'Which one you need', level: 2 }).isVisible(),
    );
    assert.ok(await sidebar.getByRole('link', { name: 'Editors', exact: true }).isVisible());
    assert.equal(await sidebar.getByRole('link', { name: 'Signals', exact: true }).count(), 0);
    // The version menu lists releases and opens their changelog entries.
    await sidebar.getByRole('button', { name: /^Version / }).click();
    await page.getByRole('link', { name: /^v\d+\.\d+\.\d+ Latest/ }).click();
    await page.getByRole('heading', { name: 'Changelog', level: 1 }).waitFor();
    await page.goto(`http://127.0.0.1:${address.port}/docs/api`);
    await page.getByRole('heading', { name: 'API reference', level: 1 }).waitFor();
    // Each package carries its concept's icon in the sidebar, here Delta's mark.
    const delta = sidebar.getByRole('button', { name: '@joinbud/delta', exact: true });
    assert.ok(await delta.first().isVisible());
    assert.ok(await delta.first().locator('svg').first().isVisible(), 'Package icons');
    assert.equal(await sidebar.getByText('Concepts', { exact: true }).count(), 0);
    // A signature renders one row per source line, not one row per token.
    await page.goto(`http://127.0.0.1:${address.port}/docs/api/compiler/CompilerInput`);
    await page.getByRole('heading', { name: 'CompilerInput', level: 1 }).waitFor();
    const rows = await page.locator('#nd-page pre code .line').count();
    assert.ok(rows >= 5 && rows <= 12, `CompilerInput signature has ${rows} lines`);
    // The code card is the CodeBlock figure; the <pre> inside it must not draw a second card.
    const nestedBorder = await page
      .locator('#nd-page figure pre')
      .first()
      .evaluate((pre) => getComputedStyle(pre).borderTopWidth);
    assert.equal(nestedBorder, '0px', 'API code renders a card inside a card');
    // Multi-line code blocks are numbered.
    assert.ok(await page.locator('#nd-page figure[data-line-numbers]').first().isVisible());
    // A guide shows React and Without React versions of a snippet as tabs.
    await page.goto(`http://127.0.0.1:${address.port}/docs/dependency-injection`);
    await page.getByRole('heading', { name: 'Dependency injection', level: 1 }).waitFor();
    await page.getByRole('tab', { name: 'Without React' }).click();
    await page.getByText('const screen = createInjector').waitFor();
    assert.ok(await page.locator('#nd-page figure[data-line-numbers]').first().isVisible());
    await page.getByRole('tab', { name: 'React', exact: true }).click();
    await page.goto(`http://127.0.0.1:${address.port}/docs`);
    await page.getByRole('heading', { name: 'Introduction', level: 1 }).waitFor();
    // A direct load fetches the index and the content of that page, and nothing of the others.
    const json = [...new Set(loaded.filter((path) => path.endsWith('.json')))];
    assert.ok(!json.includes('/reference.json') && !json.includes('/search.json'), `${json}`);
    loaded.length = 0;
    await page.goto(`http://127.0.0.1:${address.port}/docs`);
    await page.getByRole('heading', { name: 'Introduction', level: 1 }).waitFor();
    assert.deepEqual([...new Set(loaded.filter((path) => path.endsWith('.json')))].sort(), [
      '/pages.json',
      '/pages/docs.json',
    ]);
    const openSearch = async (query: string) => {
      await page
        .getByRole('button', { name: /search/i })
        .first()
        .click();
      const input = page.getByRole('dialog').getByRole('combobox');
      await input.fill(query);
      return page.getByRole('dialog');
    };
    // API members are searchable by their descriptions.
    let dialog = await openSearch('observe changed values after the outermost batch');
    await dialog
      .getByRole('option')
      .filter({ hasText: /deltaReadonlySignal$/ })
      .first()
      .click();
    await page.getByRole('heading', { name: 'ReadonlySignal', level: 1 }).waitFor();
    assert.ok(await page.getByRole('cell', { name: /Observe changed values/ }).isVisible());
    assert.ok((await page.locator('pre span[style]').count()) > 1);
    await page.getByRole('button', { name: 'Copy Text' }).first().click();
    await page.getByRole('button', { name: 'Copied Text' }).first().waitFor();
    assert.equal(
      (await page.evaluate(() => navigator.clipboard.readText())).trim(),
      (await page.locator('pre code').first().textContent())?.trim(),
    );
    await page.locator('#nd-page').getByRole('link', { name: 'Counter', exact: true }).click();
    await page.getByRole('heading', { name: 'Counter', level: 1 }).waitFor();
    await page.reload();
    await page.getByRole('heading', { name: 'Counter', level: 1 }).waitFor();
    const counterCode = await page.locator('pre').first().textContent();
    // Example pages show the teaching code only, never the verification below it.
    assert.ok(counterCode?.includes('currentCount.subscribe('));
    assert.ok(!counterCode?.includes('assert'));
    dialog = await openSearch('thereisnosuchsymbol');
    await dialog.getByText('No matching pages.').waitFor();
    await page.keyboard.press('Escape');
    // An authored guide embeds checked example source and links between pages in the client.
    await page.goto(`http://127.0.0.1:${address.port}/docs/signals`);
    await page.getByRole('heading', { level: 1 }).waitFor();
    assert.ok((await page.locator('#nd-page pre.shiki').count()) > 0);
    await page.getByRole('button', { name: 'Toggle Theme' }).first().click();
    await page.waitForFunction(() => document.documentElement.classList.contains('dark'));
    dialog = await openSearch('Architecture');
    await dialog
      .getByRole('option')
      .filter({ hasText: /ConceptsArchitecture$/ })
      .first()
      .click();
    await page.getByRole('heading', { name: 'Build-time and runtime separation' }).waitFor();
    // Each diagram ships a light and a dark rendering.
    await page.waitForFunction(
      (count) =>
        Array.from(document.querySelectorAll<HTMLImageElement>('#nd-page img')).length === count &&
        Array.from(document.querySelectorAll<HTMLImageElement>('#nd-page img')).every(
          (img) => img.complete && img.naturalWidth > 0 && Boolean(img.alt),
        ),
      galleryCount * 2,
    );
    assert.equal(
      await page
        .locator('#nd-page img.jb-figure-dark')
        .evaluateAll(
          (images) => images.filter((img) => getComputedStyle(img).display !== 'none').length,
        ),
      galleryCount,
    );
    for (const title of galleryAdditions) {
      const heading = page.getByRole('heading', { name: title, exact: true });
      await heading.scrollIntoViewIfNeeded();
      const image = page.getByRole('img', { name: title, exact: true });
      await image.scrollIntoViewIfNeeded();
      assert.ok(await image.isVisible());
      assert.match((await image.getAttribute('src')) ?? '', /\.dark\.svg$/);
      const target = await image.evaluate((node: HTMLImageElement) => node.currentSrc);
      const svg = await page.request.get(target);
      assert.ok(svg.ok());
      assert.match(await svg.text(), new RegExp(`<title[^>]*>${title}</title>`));
    }
    // Offline, a page opened before is readable and any other says why it is not. The installed
    // app saves everything, search included.
    const reader = await browser.newContext();
    const saved = await reader.newPage();
    saved.on('pageerror', (error) => errors.push(`offline: ${error.message}`));
    const open = (path: string) => saved.goto(`http://127.0.0.1:${address.port}${path}`);
    const title = (name: string) => saved.getByRole('heading', { name, level: 1 }).waitFor();
    await open('/docs/signals');
    await title('Signals');
    await saved.waitForFunction(() => navigator.serviceWorker.controller);
    await saved.reload();
    await title('Signals');
    await reader.setOffline(true);
    await saved.reload();
    await title('Signals');
    await saved.locator('#nd-page pre.shiki').first().waitFor();
    await open('/docs/forms');
    await saved.getByText('This page could not be loaded.').waitFor();
    await reader.setOffline(false);
    await saved.getByRole('button', { name: 'Try again' }).click();
    await saved.locator('#nd-page pre.shiki').first().waitFor();
    await saved.evaluate(async () => {
      navigator.serviceWorker.controller?.postMessage('save-all');
      while (!(await caches.match('/all-pages-saved')))
        await new Promise((resolve) => setTimeout(resolve, 100));
    });
    await reader.setOffline(true);
    await open('/docs/api/delta/ReadonlySignal');
    await title('ReadonlySignal');
    await saved.getByRole('cell', { name: /Observe changed values/ }).waitFor();
    await saved
      .getByRole('button', { name: /search/i })
      .first()
      .click();
    await saved.getByRole('dialog').getByRole('combobox').fill('router');
    await saved.getByRole('dialog').getByRole('option').first().waitFor();
    await reader.close();
    assert.deepEqual(errors, []);
    console.log(
      `Chrome ${browser.version()} passed the Fumadocs layout, header tabs, per-tab sidebars, signature lines, search dialog, direct reload, highlighting, copy, theme toggle and all 18 loaded architecture diagrams.`,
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
      await guidePage.goto(`${base}/docs/architecture`);
      await guidePage.getByRole('heading', { name: 'Architecture' }).waitFor();
      await apiPage.goto(`${base}/docs/api/delta/ReadonlySignal`);
      await apiPage.getByRole('cell', { name: /Observe changed values/ }).waitFor();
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
      // The restored comment comes back through the same refresh, so wait for it.
      await apiPage.getByRole('cell', { name: /Observe changed values/ }).waitFor();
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
