// Adapter fixture for @joinbud/gate-angular: server rendering in Bun, then Chrome with
// zoneless and zone-based change detection. Run with
// `bun run --cwd packages/gate/angular test:browser` after building @joinbud/gate.
// The JIT compiler must load before any Angular package that ships partially compiled code.
import '@angular/compiler';
import assert from 'node:assert/strict';
import { provideZonelessChangeDetection } from '@angular/core';
import { bootstrapApplication, provideClientHydration } from '@angular/platform-browser';
import { provideServerRendering, renderApplication } from '@angular/platform-server';
import { withFixture } from '../../../../scripts/delta/browser.ts';
import { projectFeatures } from '../../server/src/index.ts';
import { App } from './app.ts';
import { modern, provideFeatures, setup } from './features.ts';
import type { Fixture } from './main.ts';

declare global {
  var gateAngular: Fixture;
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

await withFixture(import.meta.dir, 'gateAngular', async (page) => {
  const themes = () => page.evaluate(() => gateAngular.themes());
  const exporting = () => page.evaluate(() => gateAngular.exporting());
  for (const zoneless of [true, false]) {
    const label = zoneless ? 'zoneless' : 'zone.js';
    await page.evaluate((mode) => gateAngular.start(mode), zoneless);
    assert.equal(await themes(), 'classic/classic', label);
    assert.equal(await exporting(), true, label);
    assert.deepEqual(
      await page.evaluate((policies) => gateAngular.publish(policies), modern),
      ['modern/modern'],
      `${label}: two features changed together are never rendered half-changed`,
    );
    await page.evaluate(() => gateAngular.publish({ 'app.export': { killSwitch: true } }));
    assert.equal(await exporting(), false, `${label}: kill switch`);
    assert.equal(await themes(), 'classic/classic', label);
    assert.equal(await page.evaluate(() => gateAngular.live()), 3, label);
    await page.evaluate(() => gateAngular.stop());
    assert.equal(await page.evaluate(() => gateAngular.live()), 0, `${label}: released`);
    await page.evaluate(() => gateAngular.publish({}));

    const hydrated = await page.evaluate(
      ([mode, body, decisions]) => gateAngular.hydrate(mode, body, decisions),
      [zoneless, markup, projection] as const,
    );
    assert.deepEqual(hydrated, { kept: true, errors: [] }, `${label}: hydration`);
    assert.equal(await themes(), 'modern/modern', label);
    await page.evaluate((decisions) => gateAngular.update(decisions), later);
    assert.equal(await themes(), 'classic/classic', `${label}: hydrated app is live`);
    await page.evaluate(() => gateAngular.stop());
  }
  console.log('gate-angular browser fixture: all checks passed');
});
