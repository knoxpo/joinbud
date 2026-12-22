// Adapter fixture for @joinbud/features-angular: server rendering in Bun, then Chrome with
// zoneless and zone-based change detection. Run with
// `bun run --cwd packages/features-angular test:browser` after building @joinbud/features.
// The JIT compiler must load before any Angular package that ships partially compiled code.
import '@angular/compiler';
import assert from 'node:assert/strict';
import { provideZonelessChangeDetection } from '@angular/core';
import { bootstrapApplication, provideClientHydration } from '@angular/platform-browser';
import { provideServerRendering, renderApplication } from '@angular/platform-server';
import { withFixture } from '../../../scripts/delta/browser.ts';
import { projectFeatures } from '../../features-server/src/index.ts';
import { App } from './app.ts';
import { modern, provideFeatures, setup } from './features.ts';
import type { Fixture } from './main.ts';

declare global {
  var featuresAngular: Fixture;
}
const server = setup();
server.publish(modern);
const html = await renderApplication(
  (context) =>
    bootstrapApplication(
      App,
      {
        providers: [
          provideServerRendering(),
          provideZonelessChangeDetection(),
          provideClientHydration(),
          provideFeatures(() => server.reader),
        ],
      },
      context,
    ),
  {
    document: '<html><head></head><body><app-root></app-root></body></html>',
    url: 'http://localhost/',
    allowedHosts: ['localhost'],
  },
);
// The whole body: Angular checks for the comment marker the server puts before the app.
const markup = html.match(/<body[^>]*>([\s\S]*)<\/body>/)?.[1] ?? '';
assert(markup.includes('ngh'), 'server markup carries hydration annotations');
const projection: unknown = projectFeatures(server.scope);
server.publish({});
const later: unknown = projectFeatures(server.scope);

await withFixture(import.meta.dir, 'featuresAngular', async (page) => {
  const themes = () => page.evaluate(() => featuresAngular.themes());
  const exporting = () => page.evaluate(() => featuresAngular.exporting());
  for (const zoneless of [true, false]) {
    const label = zoneless ? 'zoneless' : 'zone.js';
    await page.evaluate((mode) => featuresAngular.start(mode), zoneless);
    assert.equal(await themes(), 'classic/classic', label);
    assert.equal(await exporting(), true, label);
    assert.deepEqual(
      await page.evaluate((policies) => featuresAngular.publish(policies), modern),
      ['modern/modern'],
      `${label}: two features changed together are never rendered half-changed`,
    );
    await page.evaluate(() => featuresAngular.publish({ 'app.export': { killSwitch: true } }));
    assert.equal(await exporting(), false, `${label}: kill switch`);
    assert.equal(await themes(), 'classic/classic', label);
    assert.equal(await page.evaluate(() => featuresAngular.live()), 3, label);
    await page.evaluate(() => featuresAngular.stop());
    assert.equal(await page.evaluate(() => featuresAngular.live()), 0, `${label}: released`);
    await page.evaluate(() => featuresAngular.publish({}));

    const hydrated = await page.evaluate(
      ([mode, body, decisions]) => featuresAngular.hydrate(mode, body, decisions),
      [zoneless, markup, projection] as const,
    );
    assert.deepEqual(hydrated, { kept: true, errors: [] }, `${label}: hydration`);
    assert.equal(await themes(), 'modern/modern', label);
    await page.evaluate((decisions) => featuresAngular.update(decisions), later);
    assert.equal(await themes(), 'classic/classic', `${label}: hydrated app is live`);
    await page.evaluate(() => featuresAngular.stop());
  }
  console.log('features-angular browser fixture: all checks passed');
});
