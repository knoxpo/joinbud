// Adapter fixture for @joinbud/delta-preact in Chrome (§9.5). Run with
// `bun run --cwd packages/delta-preact test:browser` after building @joinbud/delta.
import assert from 'node:assert/strict';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { withFixture } from '../../../scripts/delta/browser.ts';
import { App } from './app.ts';
import type { Fixture } from './main.ts';

declare global {
  var deltaPreact: Fixture;
}
const serverHtml = renderToString(h(App, null));

await withFixture(import.meta.dir, 'deltaPreact', async (page) => {
  const call = <T>(run: () => T | Promise<T>) => page.evaluate(run);
  await call(() => deltaPreact.mount());
  assert.equal(await call(() => deltaPreact.text('#total')), '1225');
  assert.equal(await call(() => deltaPreact.text('#big')), '25');
  // One row changes: that row and the aggregates that include it render, nothing else.
  assert.deepEqual(await call(() => deltaPreact.patch(30, 300)), { 'row 30': 1, total: 1 });
  assert.deepEqual(await call(() => deltaPreact.patch(5, 50)), { 'row 5': 1, total: 1, big: 1 });
  assert.deepEqual(
    await call(() => deltaPreact.patch(5, 50)),
    {},
    'an equal value renders nothing',
  );
  assert.deepEqual(
    await call(() => deltaPreact.patchMany([1, 2], 9)),
    { 'row 1': 1, 'row 2': 1, total: 1 },
    'a batch renders each reader once',
  );
  const before = (await call(() => deltaPreact.calls())).effect.length;
  await call(() => deltaPreact.click());
  assert.equal(await call(() => deltaPreact.text('#local')), '1');
  assert.deepEqual(
    (await call(() => deltaPreact.calls())).effect.slice(before),
    [1],
    'effect follows the signal',
  );
  await call(() => deltaPreact.key('a'));
  assert.deepEqual((await call(() => deltaPreact.calls())).keys, ['a1'], 'latest handler, once');
  await call(() => deltaPreact.setFail(true));
  assert.equal(
    await call(() => deltaPreact.text('#risky')),
    'failed: derived failure',
    'error boundary',
  );
  await call(() => deltaPreact.setFail(false));
  // Unmount releases the component's view and stops its effect.
  await call(() => deltaPreact.unmount());
  const idle = await call(() => deltaPreact.calls());
  await call(() => deltaPreact.patch(40, 1));
  await call(() => deltaPreact.key('b'));
  const after = await call(() => deltaPreact.calls());
  assert.equal(after.predicate, idle.predicate, 'view released after unmount');
  assert.deepEqual(after.keys, idle.keys, 'host listener stopped after unmount');
  for (const [id, quantity] of [
    [30, 30],
    [5, 5],
    [1, 1],
    [2, 2],
    [40, 40],
  ])
    await page.evaluate(([i, q]) => deltaPreact.patch(i, q), [id, quantity] as const);
  // Server markup hydrates unchanged and stays live.
  const hydrated = await page.evaluate((html) => deltaPreact.hydrate(html), serverHtml);
  assert.equal(hydrated, serverHtml, 'hydration kept the server markup');
  await call(() => deltaPreact.patch(9, 900));
  assert.equal(
    await call(() => deltaPreact.text('[data-row="9"]')),
    '900',
    'hydrated tree is live',
  );
  console.log('delta-preact browser fixture: all checks passed');
});
