// Adapter fixture for @joinbud/features-vue: server rendering in Bun, then Chrome. Run with
// `bun run --cwd packages/features-vue test:browser` after building @joinbud/features.
import assert from 'node:assert/strict';
import { createSSRApp } from 'vue';
import { renderToString } from 'vue/server-renderer';
import { withFixture } from '../../../scripts/delta/browser.ts';
import { projectFeatures } from '../../features-server/src/index.ts';
import { App } from './app.ts';
import { modern, setup } from './features.ts';
import type { Fixture } from './main.ts';

declare global {
  var featuresVue: Fixture;
}
const server = setup();
server.publish(modern);
const html = await renderToString(createSSRApp(App, { reader: server.reader }));
const projection: unknown = projectFeatures(server.scope);
server.publish({});
const later: unknown = projectFeatures(server.scope);

await withFixture(
  import.meta.dir,
  'featuresVue',
  async (page) => {
    const themes = () => page.evaluate(() => featuresVue.themes());
    const exporting = () => page.evaluate(() => featuresVue.exporting());
    await page.evaluate(() => featuresVue.mount());
    assert.equal(await themes(), 'classic/classic');
    assert.equal(await exporting(), true);
    assert.deepEqual(
      await page.evaluate((policies) => featuresVue.publish(policies), modern),
      ['modern/modern'],
      'two features changed together are never rendered half-changed',
    );
    await page.evaluate(() => featuresVue.publish({ 'app.export': { killSwitch: true } }));
    assert.equal(await exporting(), false, 'kill switch');
    assert.equal(await themes(), 'classic/classic');
    assert.equal(await page.evaluate(() => featuresVue.live()), 3);
    await page.evaluate(() => featuresVue.unmount());
    assert.equal(await page.evaluate(() => featuresVue.live()), 0, 'released after unmount');

    const hydrated = await page.evaluate(
      ([markup, decisions]) => featuresVue.hydrate(markup, decisions),
      [html, projection] as const,
    );
    assert.deepEqual(hydrated, { html, kept: true, warnings: [] }, 'hydration without mismatch');
    assert.equal(await themes(), 'modern/modern');
    await page.evaluate((decisions) => featuresVue.update(decisions), later);
    assert.equal(await themes(), 'classic/classic', 'hydrated tree is live');
    console.log('features-vue browser fixture: all checks passed');
  },
  [],
  {
    __VUE_OPTIONS_API__: 'true',
    __VUE_PROD_DEVTOOLS__: 'false',
    __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'true',
  },
);
