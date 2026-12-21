// §9.5 adapter fixture for @joinbud/delta-angular: server rendering in Bun, then Chrome with
// zoneless and zone-based change detection, and hydration of the server markup.
// Run with `bun run --cwd packages/delta-angular test:browser` after building @joinbud/delta.
// The JIT compiler must load before any Angular package that ships partially compiled code.
import '@angular/compiler';
import assert from 'node:assert/strict';
import { provideZonelessChangeDetection } from '@angular/core';
import { bootstrapApplication, provideClientHydration } from '@angular/platform-browser';
import { provideServerRendering, renderApplication } from '@angular/platform-server';
import { inspect } from '@joinbud/delta/devtools';
import { withFixture } from '../../../scripts/delta/browser.ts';
import { App, total } from './app.ts';
import type { Fixture } from './main.ts';

declare global {
  var deltaAngular: Fixture;
}

// A-47: server render. The app is destroyed after rendering, so nothing stays subscribed.
const page = await renderApplication(
  (context) =>
    bootstrapApplication(
      App,
      {
        providers: [
          provideServerRendering(),
          provideZonelessChangeDetection(),
          provideClientHydration(),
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
assert.match(page, /<output id="total">190<\/output>/, 'server markup has the value');
assert.match(page, /<output id="net">190<\/output>/, 'server markup has the bridged value');
assert.equal(inspect(total).observed, false, 'no subscription outlives the server render');
// The whole body: Angular checks for the comment marker the server puts before the app.
const markup = page.match(/<body[^>]*>([\s\S]*)<\/body>/)?.[1] ?? '';
assert(markup.includes('ngh'), 'server markup carries hydration annotations');

await withFixture(import.meta.dir, 'deltaAngular', async (browser) => {
  const call = <T>(run: () => T | Promise<T>) => browser.evaluate(run);
  for (const zoneless of [true, false]) {
    const label = zoneless ? 'zoneless' : 'zone';
    await browser.evaluate((mode) => deltaAngular.start(mode), zoneless);
    assert.equal(await call(() => deltaAngular.text('#total')), '190', `${label}: initial total`);
    assert.equal(await call(() => deltaAngular.text('#big')), '10', `${label}: initial view`);
    assert((await call(() => deltaAngular.patch(3, 300))) > 0, `${label}: template updated`);
    assert.equal(await call(() => deltaAngular.text('#row')), '300', `${label}: row`);
    assert.equal(await call(() => deltaAngular.text('#total')), '487', `${label}: total`);
    assert.equal(await call(() => deltaAngular.patch(3, 300)), 0, `${label}: same value`);
    await call(() => deltaAngular.patchMany([0, 1, 2], 100));
    assert.equal(await call(() => deltaAngular.text('#total')), '784', `${label}: batch`);
    // Angular -> Delta bridge: an Angular signal write reaches a Delta computed.
    await call(() => deltaAngular.click('#discount'));
    assert.equal(await call(() => deltaAngular.text('#net')), '774', `${label}: Angular to Delta`);
    await call(() => deltaAngular.setFail(true));
    const reported = await call(() => deltaAngular.errors());
    assert(
      reported.some((error) => error.includes('derived failure')),
      `${label}: error reported`,
    );
    await call(() => deltaAngular.setFail(false));
    assert.equal(await call(() => deltaAngular.text('#risky')), 'fine', `${label}: recovered`);
    await call(() => deltaAngular.errors());
    await call(() => deltaAngular.stop());
    const idle = await call(() => deltaAngular.calls());
    await call(() => deltaAngular.patch(5, 55));
    assert.equal(
      (await call(() => deltaAngular.calls())).predicate,
      idle.predicate,
      `${label}: released`,
    );
    for (const [id, quantity] of [
      [5, 5],
      [3, 3],
      [0, 0],
      [1, 1],
      [2, 2],
    ])
      await browser.evaluate(([i, q]) => deltaAngular.patch(i, q), [id, quantity] as const);
  }
  // Hydration: the server's DOM is kept, not re-created, and stays live.
  const hydrated = await browser.evaluate((html) => deltaAngular.hydrate(html), markup);
  assert.deepEqual(hydrated, { reused: true, hydrated: false }, 'hydration reused the server DOM');
  assert.deepEqual(
    (await call(() => deltaAngular.errors())).filter((error) => /NG05|ydrat/.test(error)),
    [],
    'no hydration error',
  );
  await call(() => deltaAngular.patch(3, 33));
  assert.equal(await call(() => deltaAngular.text('#row')), '33', 'hydrated app is live');
  console.log('delta-angular browser fixture: all checks passed');
});
