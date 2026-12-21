// Adapter fixture for @joinbud/delta-vue in Chrome (§9.5). Run with
// `bun run --cwd packages/delta-vue test:browser` after building @joinbud/delta.
import assert from 'node:assert/strict';
import { createSSRApp } from 'vue';
import { renderToString } from 'vue/server-renderer';
import { withFixture } from '../../../scripts/delta/browser.ts';
import { App } from './app.ts';
import type { Fixture } from './main.ts';

declare global {
  var deltaVue: Fixture;
}
const serverHtml = await renderToString(createSSRApp(App));

await withFixture(
  import.meta.dir,
  'deltaVue',
  async (page) => {
    const call = <T>(run: () => T | Promise<T>) => page.evaluate(run);
    await call(() => deltaVue.mount());
    assert.equal(await call(() => deltaVue.text('#total')), '1225');
    assert.equal(await call(() => deltaVue.text('#big')), '25');
    assert.deepEqual(await call(() => deltaVue.patch(30, 300)), { 'row 30': 1, total: 1 });
    assert.deepEqual(await call(() => deltaVue.patch(5, 50)), { 'row 5': 1, total: 1, big: 1 });
    assert.deepEqual(await call(() => deltaVue.patch(5, 50)), {}, 'an equal value renders nothing');
    assert.deepEqual(
      await call(() => deltaVue.patchMany([1, 2], 9)),
      { 'row 1': 1, 'row 2': 1, total: 1 },
      'a batch renders each reader once',
    );
    await call(() => deltaVue.setFail(true));
    assert.equal(
      await call(() => deltaVue.text('#risky')),
      'failed: derived failure',
      'errorCaptured',
    );
    await call(() => deltaVue.setFail(false));
    await call(() => deltaVue.unmount());
    const idle = await call(() => deltaVue.calls());
    await call(() => deltaVue.patch(40, 1));
    assert.equal(
      (await call(() => deltaVue.calls())).predicate,
      idle.predicate,
      'view released after unmount',
    );
    for (const [id, quantity] of [
      [30, 30],
      [5, 5],
      [1, 1],
      [2, 2],
      [40, 40],
    ])
      await page.evaluate(([i, q]) => deltaVue.patch(i, q), [id, quantity] as const);
    const hydrated = await page.evaluate((html) => deltaVue.hydrate(html), serverHtml);
    assert.deepEqual(hydrated.warnings, [], 'no hydration mismatch');
    assert.equal(hydrated.html, serverHtml, 'hydration kept the server markup');
    await call(() => deltaVue.patch(9, 900));
    assert.equal(await call(() => deltaVue.text('[data-row="9"]')), '900', 'hydrated tree is live');
    console.log('delta-vue browser fixture: all checks passed');
  },
  [],
  {
    __VUE_OPTIONS_API__: 'true',
    __VUE_PROD_DEVTOOLS__: 'false',
    __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'true',
  },
);
