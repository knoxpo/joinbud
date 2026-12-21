import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { resolvedDocuments, wireRequest } from './request-fixture';

const assets = new Map<string, string>();
for (const [prefix, relative] of [
  ['dist', '../dist'],
  ['di', '../../di/dist'],
  ['signals', '../../signals/dist'],
  ['decorators', '../../decorators/dist'],
]) {
  const directory = join(import.meta.dir, relative);
  for (const file of await readdir(directory))
    if (file.endsWith('.js') && file !== 'server.js')
      assets.set(`/${prefix}/${file}`, join(directory, file));
}
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  fetch(request) {
    const path = new URL(request.url).pathname;
    if (path.startsWith('/wire/') || path === '/wire-data') return wireRequest(request);
    const asset = assets.get(path);
    if (asset) return new Response(Bun.file(asset));
    if (/^\/(?:dist|di|signals|decorators)\//.test(path))
      return new Response(null, { status: 404 });
    return new Response(
      Bun.file(
        join(import.meta.dir, path.startsWith('/guard/') ? 'navigation.html' : 'index.html'),
      ),
    );
  },
});
try {
  const browser = await chromium.launch({
    channel: process.env.CHROME_PATH ? undefined : 'chrome',
    executablePath: process.env.CHROME_PATH,
    headless: true,
  });
  try {
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    async function entry(href: string, pops: number) {
      await page.waitForFunction(
        ({ href, pops }) => {
          const text = document.querySelector('#entry')?.textContent;
          if (!text) return false;
          const current = JSON.parse(text);
          return current.href === href && current.pops === pops;
        },
        { href, pops },
      );
      const content = await page.locator('#entry').textContent();
      assert(content);
      return JSON.parse(content);
    }
    await page.goto(server.url.href);
    const initial = await entry('/', 0);
    assert.equal(initial.index, 0);
    await page.getByRole('button', { name: 'Open item' }).click();
    const item = await entry('/items/a%2Fb#first', 0);
    assert.equal(item.itemId, 'a/b');
    assert.equal(item.index, 1);
    assert.equal(item.lineage, initial.lineage);
    assert.notEqual(item.key, initial.key);
    await page.getByRole('button', { name: 'Replace fragment' }).click();
    const replacement = await entry('/items/a%2Fb#replaced', 0);
    assert.equal(replacement.key, item.key);
    await page.getByRole('button', { name: 'Visit foreign entry' }).click();
    assert.equal((await entry('/outside', 0)).index, null);
    await page.getByRole('button', { name: 'Replace fragment' }).click();
    assert.equal((await entry('/outside#replaced', 0)).foreignValue, 'owned elsewhere');
    await page.goBack();
    assert.equal((await entry(replacement.href, 1)).key, item.key);
    await page.goBack();
    assert.equal((await entry('/', 2)).key, initial.key);
    await page.goForward();
    assert.equal((await entry(replacement.href, 3)).key, item.key);
    await page.reload();
    assert.equal((await entry(replacement.href, 0)).key, item.key);
    for (const foreign of [false, true]) {
      await page.goto(new URL('/guard/home', server.url).href);
      await page.waitForFunction(
        () => document.querySelector('#committed')?.textContent === '/guard/home',
      );
      if (foreign) await page.getByRole('button', { name: 'Add external entry' }).click();
      await page.getByRole('button', { name: 'Edit invoice' }).click();
      await page.waitForFunction(
        () => document.querySelector('#committed')?.textContent === '/guard/invoice/1',
      );
      await page.getByLabel('Draft').fill('unsaved form');
      await page.goBack();
      if (foreign) {
        await page.waitForFunction(
          () => document.querySelector('#error')?.textContent === 'history-recovery-required',
        );
        assert.equal(new URL(page.url()).pathname, '/guard/foreign');
      } else {
        await page.waitForFunction(
          () =>
            document.querySelector('#checks')?.textContent === '1' &&
            location.pathname === '/guard/invoice/1',
        );
      }
      assert.equal(await page.locator('#committed').textContent(), '/guard/invoice/1');
      assert.equal(await page.getByLabel('Draft').inputValue(), 'unsaved form');
      assert.equal(await page.locator('#checks').textContent(), '1');
    }
    // A-68 / ROUTE-19: reload, tab closure and leaving the document follow the browser-unload
    // policy. Leave guards are never consulted; only an application beforeunload handler prompts.
    const unload = await browser.newPage();
    unload.on('pageerror', (error) => errors.push(error.message));
    const dialogs: string[] = [];
    unload.on('dialog', (dialog) => {
      dialogs.push(dialog.type());
      void dialog.dismiss();
    });
    const leaveChecks = () => unload.evaluate(() => sessionStorage.getItem('leaveChecks'));
    const committed = (href: string) =>
      unload.waitForFunction(
        (expected) => document.querySelector('#committed')?.textContent === expected,
        href,
      );
    await unload.goto(new URL('/guard/home', server.url).href);
    await committed('/guard/home');
    await unload.getByRole('button', { name: 'Edit invoice' }).click();
    await committed('/guard/invoice/1');
    await unload.getByLabel('Draft').fill('unsaved form');
    await unload.reload();
    await committed('/guard/invoice/1');
    assert.equal(await leaveChecks(), null, 'reload must not run leave guards');
    assert.equal(await unload.getByLabel('Draft').inputValue(), '');
    assert.deepEqual(dialogs, []);
    await unload.getByLabel('Draft').fill('unsaved form');
    await unload.getByRole('button', { name: 'Protect unsaved draft' }).click();
    // Dismissing the browser's own prompt cancels the document unload and keeps router state.
    await unload.reload().catch(() => undefined);
    assert.deepEqual(dialogs, ['beforeunload']);
    assert.equal(await unload.getByLabel('Draft').inputValue(), 'unsaved form');
    assert.equal(await unload.locator('#committed').textContent(), '/guard/invoice/1');
    assert.equal(await leaveChecks(), null, 'a guarded unload must not run leave guards');
    // With nothing unsaved the application's handler does not prompt.
    await unload.getByLabel('Draft').fill('');
    await unload.reload();
    await committed('/guard/invoice/1');
    assert.deepEqual(dialogs, ['beforeunload']);
    assert.equal(await leaveChecks(), null);
    await unload.close();
    const origin = server.url.origin;
    const unauthorized = await page.request.get(`${origin}/wire/1`);
    assert.equal(unauthorized.status(), 403);
    await page.context().addCookies([{ name: 'fixtureViewer', value: 'sam', url: origin }]);
    const requests: string[] = [];
    page.on('request', (req) => requests.push(new URL(req.url()).pathname));
    const initialResolutions = resolvedDocuments();
    const doc = await page.goto(`${origin}/wire/1#initial`);
    const documentHtml = await doc?.text();
    assert(documentHtml?.includes('<h1>sam invoice 1</h1>'));
    assert(!documentHtml?.includes('private-resolver-output'));
    const status = page.locator('#status');
    await page.waitForFunction(() => document.querySelector('#status')?.textContent === 'hydrated');
    assert.equal(resolvedDocuments(), initialResolutions + 1);
    assert(!requests.includes('/wire-data'));
    await page.getByRole('button', { name: 'Next invoice' }).click();
    await page.getByRole('heading', { name: 'sam invoice 2' }).waitFor();
    await page.getByLabel('Draft').fill('unsaved edit');
    for (const [label, state] of [
      ['Denied invoice', 'denied'],
      ['Conflicting invoice', 'route-match-conflict'],
    ]) {
      await page.getByRole('button', { name: label }).click();
      await page.waitForFunction(
        (expected) => document.querySelector('#status')?.textContent === expected,
        state,
      );
      assert.equal(await status.textContent(), state);
      assert.equal(await page.getByRole('heading').textContent(), 'sam invoice 2');
      assert.equal(new URL(page.url()).pathname, '/wire/2');
      assert.equal(await page.getByLabel('Draft').inputValue(), 'unsaved edit');
    }
    assert.equal(resolvedDocuments(), initialResolutions + 2);
    assert.equal(requests.filter((path) => path === '/wire-data').length, 3);
    assert(!requests.includes('/dist/server.js'));
    assert.deepEqual(errors, []);
    console.log(
      `Chrome ${browser.version()} passed encoded parameter, entry identity, push/replace/back/forward/reload foreign state preservation, guarded back restoration, browser-unload separation (no leave guards on reload, opt-in beforeunload), and explicit foreign-entry recovery with the draft retained, plus guarded document/data requests and initial snapshot equivalence.`,
    );
  } finally {
    await browser.close();
  }
} finally {
  await server.stop(true);
}
