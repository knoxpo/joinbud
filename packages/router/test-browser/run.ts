import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const assets = new Map<string, string>();
for (const [prefix, relative] of [
  ['dist', '../dist'],
  ['di', '../../di/dist'],
  ['signals', '../../signals/dist'],
]) {
  const directory = join(import.meta.dir, relative);
  for (const file of await readdir(directory))
    if (file.endsWith('.js')) assets.set(`/${prefix}/${file}`, join(directory, file));
}
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  fetch(request) {
    const path = new URL(request.url).pathname;
    const asset = assets.get(path);
    if (asset) return new Response(Bun.file(asset));
    if (/^\/(?:dist|di|signals)\//.test(path)) return new Response(null, { status: 404 });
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
    assert.deepEqual(errors, []);
    console.log(
      `Chrome ${browser.version()} passed encoded parameter, entry identity, push/replace/back/forward/reload foreign state preservation, guarded back restoration, and explicit foreign-entry recovery with the draft retained.`,
    );
  } finally {
    await browser.close();
  }
} finally {
  await server.stop(true);
}
