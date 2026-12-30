// §9.5 adapter fixture for @joinbud/delta-react in a real browser (development React, so
// Strict Mode replays effects). Run with `bun run --cwd packages/delta-react test:browser`
// after building @joinbud/delta.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import type { Fixture } from './main.tsx';

declare global {
  var deltaReact: Fixture;
}

const server = await createServer({
  root: resolve(import.meta.dir),
  configFile: false,
  plugins: [react()],
  server: { host: '127.0.0.1', port: 0 },
  logLevel: 'warn',
  optimizeDeps: { force: true },
});
await server.listen();
const address = server.httpServer?.address();
assert(address && typeof address === 'object');
const browser = await chromium.launch({
  headless: true,
  channel: process.env.CHROME_PATH ? undefined : 'chrome',
  executablePath: process.env.CHROME_PATH,
  args: ['--js-flags=--expose-gc'],
});
let failed = false;
try {
  const page = await browser.newPage();
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto(`http://127.0.0.1:${address.port}`);
  await page.waitForFunction(() => 'deltaReact' in globalThis);
  const call = <T>(run: () => T | Promise<T>) => page.evaluate(run);
  const delta = async (act: () => Promise<void>) => {
    const before = await call(() => deltaReact.commits());
    await call(act);
    const after = await call(() => deltaReact.commits());
    return Object.fromEntries(
      Object.entries(after)
        .map(([name, count]) => [name, count - (before[name] ?? 0)])
        .filter(([, count]) => count !== 0),
    );
  };

  for (const strict of [true, false]) {
    const label = strict ? 'StrictMode' : 'plain';
    await call(() => deltaReact.unmount());
    await page.evaluate((mode) => deltaReact.mount(mode), strict);
    assert.equal(await call(() => deltaReact.text('#total')), '4950', `${label}: initial total`);
    assert.equal(await call(() => deltaReact.text('#big')), '50', `${label}: initial view`);

    // A-48: one row changes; that row and the aggregates that include it commit, nothing else.
    assert.deepEqual(
      await delta(() => deltaReact.patch(5, 500)),
      { 'row 5': 1, total: 1, big: 1 },
      `${label}: one row`,
    );
    assert.equal(await call(() => deltaReact.text('[data-row="5"]')), '500');
    assert.equal(await call(() => deltaReact.text('#big')), '51');
    // An equal value publishes nothing.
    assert.deepEqual(await delta(() => deltaReact.patch(5, 500)), {}, `${label}: same value`);
    // A row change that leaves an aggregate equal does not commit that aggregate's reader.
    assert.deepEqual(
      await delta(() => deltaReact.patch(60, 61)),
      { 'row 60': 1, total: 1 },
      `${label}: view unchanged`,
    );
    // A batch commits each reader once.
    assert.deepEqual(
      await delta(() => deltaReact.patchMany([1, 2, 3], 7)),
      { 'row 1': 1, 'row 2': 1, 'row 3': 1, total: 1 },
      `${label}: batch`,
    );

    // useDeltaSignal + useDeltaEffect: the effect follows the signal, with cleanup between runs.
    const before = await call(() => deltaReact.calls());
    await call(() => deltaReact.click());
    const after = await call(() => deltaReact.calls());
    assert.equal(await call(() => deltaReact.text('#local')), '1', `${label}: local signal`);
    assert.deepEqual(after.effect.slice(before.effect.length), [1], `${label}: effect reran once`);
    assert.equal(after.cleanups - before.cleanups, 1, `${label}: cleanup before rerun`);

    // useHostListener: one call per event, with the handler of the latest render.
    await call(() => deltaReact.key('a'));
    assert.deepEqual(
      (await call(() => deltaReact.calls())).keys.slice(before.keys.length),
      ['a1'],
      `${label}: host listener`,
    );

    // Error path: a failing derived value reaches the error boundary.
    await call(() => deltaReact.setFail(true));
    assert.equal(
      await call(() => deltaReact.text('#risky')),
      'failed: derived failure',
      `${label}: error boundary`,
    );
    await call(() => deltaReact.setFail(false));

    // A-49: after unmount the component's view stops being maintained and effects stop.
    await call(() => deltaReact.unmount());
    const idle = await call(() => deltaReact.calls());
    await call(() => deltaReact.patch(70, 1));
    await call(() => deltaReact.key('b'));
    const later = await call(() => deltaReact.calls());
    assert.equal(later.predicate, idle.predicate, `${label}: view released after unmount`);
    assert.equal(later.effect.length, idle.effect.length, `${label}: effect stopped after unmount`);
    assert.deepEqual(later.keys, idle.keys, `${label}: host listener stopped after unmount`);
    await call(() => deltaReact.patch(70, 70));
    await call(() => deltaReact.patch(5, 5));
    await call(() => deltaReact.patch(60, 60));
    await call(() => deltaReact.patchMany([1, 2, 3], 2));
    await call(() => deltaReact.patch(1, 1));
    await call(() => deltaReact.patch(3, 3));
  }

  // A-47: server markup hydrates without a mismatch and then follows changes.
  const { server: html, client } = await call(() => deltaReact.hydrate());
  assert.equal(client, html, 'hydration kept the server markup');
  assert.deepEqual(await call(() => deltaReact.errors()), [], 'no hydration error');
  await call(() => deltaReact.patch(9, 900));
  assert.equal(await call(() => deltaReact.text('[data-row="9"]')), '900', 'hydrated tree is live');
  await call(() => deltaReact.unmount());

  // A-43: a render React abandons leaves a view built; it is disposed once React's state for
  // that render is collected.
  assert.equal(
    await call(() => deltaReact.abandon()),
    'waiting',
    'the abandoned subtree never committed',
  );
  const built = await call(() => deltaReact.calls());
  assert(built.abandoned > 0, 'the abandoned render built its view');
  await call(() => deltaReact.collect());
  const settled = await call(() => deltaReact.calls());
  await call(() => deltaReact.patch(20, 21));
  const final = await call(() => deltaReact.calls());
  assert.equal(final.abandoned, settled.abandoned, 'the abandoned view is no longer maintained');

  assert.deepEqual(pageErrors, [], 'no uncaught page error');
  console.log('delta-react browser fixture: all checks passed');
} catch (error) {
  failed = true;
  console.error(error);
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
