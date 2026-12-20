import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import type { Browser } from 'playwright-core';
import { build } from 'vite';

async function bundle(entry: string) {
  const result = await build({
    root: resolve('apps/invoice'),
    configFile: false,
    logLevel: 'error',
    build: {
      write: false,
      rolldownOptions: { input: resolve('apps/invoice/src', entry), output: { format: 'iife' } },
    },
  });
  assert('output' in result);
  assert.equal(result.output.length, 1);
  const [chunk] = result.output;
  assert(chunk.type === 'chunk');
  assert.deepEqual([...chunk.imports, ...chunk.dynamicImports], []);
  return chunk;
}

export async function routeControls(browser: Browser) {
  const plain = await bundle('no-router.ts');
  const modules = Object.keys(plain.modules).join('\n');
  for (const name of ['forms', 'di', 'signals'])
    assert(modules.includes(`/packages/${name}/dist/`));
  assert.doesNotMatch(modules, /react-router|\/packages\/router\/|\.joinbud\/|\/server\.js/);
  const page = await browser.newPage();
  await page.route('http://127.0.0.1/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<body></body>' }),
  );
  await page.goto('http://127.0.0.1/');
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.evaluate(() => {
    const listen = window.addEventListener;
    window.addEventListener = (
      type: string,
      cb: EventListenerOrEventListenerObject,
      options?: boolean | AddEventListenerOptions,
    ) => {
      if (type === 'popstate' || type === 'hashchange') throw Error(type);
      listen.call(window, type, cb, options);
    };
    history.replaceState = history.pushState = () => {
      throw Error('unexpected history change');
    };
  });
  await page.addScriptTag({ content: plain.code });
  assert.equal(await page.locator('body').textContent(), '["Consulting",false]', errors.join(' '));
  assert.equal(errors.length, 0, errors.join('\n'));
  await page.close();
  const test = await browser.newPage();
  test.on('pageerror', (e) => errors.push(e.message));
  test.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await test.addScriptTag({ content: (await bundle('outlet-check.tsx')).code });
  const change = test.getByRole('button');
  for (const [i, n] of [1, 2, 0, 1].entries()) {
    if (i) await change.click({ timeout: 4000 });
    await test.waitForFunction((count) => document.querySelectorAll('span').length === count, n, {
      timeout: 4000,
    });
    await test.evaluate(
      () =>
        new Promise<void>((done) =>
          requestAnimationFrame(() => requestAnimationFrame(() => done())),
        ),
    );
  }
  assert.deepEqual(errors, [
    'duplicate-router-outlet [[],null]',
    'missing-router-outlet [[],null]',
  ]);
  await test.close();
  console.log('Router-free invoice bundle and conditional React placements verified');
}
