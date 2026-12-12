import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const dist = join(import.meta.dir, '../dist');
const assets = new Set((await readdir(dist)).filter((name) => name.endsWith('.js')));
assert(assets.has('index.js'), 'Build @joinbud/router before the browser test');
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  fetch(request) {
    const path = new URL(request.url).pathname;
    if (path.startsWith('/dist/')) {
      const name = path.slice('/dist/'.length);
      return assets.has(name)
        ? new Response(Bun.file(join(dist, name)))
        : new Response(null, { status: 404 });
    }
    return new Response(Bun.file(join(import.meta.dir, 'index.html')));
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
    assert.deepEqual(errors, []);
    console.log(
      `Chrome ${browser.version()} passed encoded parameter, entry identity, push/replace/back/forward/reload and foreign state preservation.`,
    );
  } finally {
    await browser.close();
  }
} finally {
  await server.stop(true);
}
