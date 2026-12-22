// Checks the sample shop in a real browser, with development React so that StrictMode replays
// effects. Run with `bun run --cwd packages/features-react test:browser`.
import assert from 'node:assert/strict';
import { projectFeatures, serializeForHtml } from '@joinbud/features-server';
import react from '@vitejs/plugin-react';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { withFixture } from '../../../scripts/delta/browser.ts';
import { App, createShop, LatePage } from './app.tsx';
import type { Fixture } from './main.tsx';

declare global {
  var featuresReact: Fixture;
}

const page = (button: string, price: string, support: string) =>
  `<button type="button">${button}</button><output>${price}</output>${support}`;
const chat = '<aside>Chat</aside>';
const contact = '<a href="/contact">Contact us</a>';
const modern = { checkout: { assign: 'modern' } };
const europe = { region: { assign: 'eu' }, currency: { assign: 'eur' } };

await withFixture(
  import.meta.dir,
  'featuresReact',
  async (browser) => {
    // React reports a hydration mismatch and an unstable snapshot here.
    const errors: string[] = [];
    browser.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    const html = () => browser.evaluate(() => featuresReact.html());
    const listeners = () => browser.evaluate(() => featuresReact.listeners());
    const show = (name: 'first' | 'second') =>
      browser.evaluate((which) => featuresReact.show(which), name);
    /** Publish a configuration and return how often each component committed. */
    const publish = async (name: 'first' | 'second', features: object) => {
      const before = await browser.evaluate(() => featuresReact.commits());
      await browser.evaluate(([to, next]) => featuresReact.publish(to, next), [
        name,
        features,
      ] as const);
      const after = await browser.evaluate(() => featuresReact.commits());
      return Object.fromEntries(
        Object.entries(after)
          .map(([component, count]) => [component, count - before[component]])
          .filter(([, count]) => count),
      );
    };

    for (const strict of [false, true]) {
      const label = strict ? 'StrictMode' : 'plain';
      await browser.evaluate((mode) => featuresReact.mount(mode), strict);
      assert.equal(await html(), page('Go to cart', 'us usd', chat), `${label}: first render`);
      assert.deepEqual(await listeners(), { first: 4, second: 0, hydrated: 0 }, label);

      assert.deepEqual(
        await publish('first', modern),
        { checkout: 1 },
        `${label}: only its reader`,
      );
      assert.equal(await html(), page('Buy now', 'us usd', chat), `${label}: switched`);
      assert.deepEqual(await publish('first', modern), {}, `${label}: only the revision changed`);

      await browser.evaluate(() => featuresReact.prices());
      assert.deepEqual(await publish('first', { ...modern, ...europe }), { price: 1 }, label);
      const prices = await browser.evaluate(() => featuresReact.prices());
      assert.deepEqual([...new Set(prices)], ['eu eur'], `${label}: never half changed`);

      assert.deepEqual(
        await publish('first', { ...modern, ...europe, chat: { killSwitch: true } }),
        { support: 1 },
        `${label}: kill switch`,
      );
      assert.equal(await html(), page('Buy now', 'eu eur', contact), `${label}: chat replaced`);
      assert.equal(await browser.evaluate(() => featuresReact.title()), 'Chat closed', label);

      await show('second');
      assert.equal(await html(), page('Go to cart', 'us usd', chat), `${label}: other reader`);
      assert.deepEqual(await listeners(), { first: 0, second: 4, hydrated: 0 }, label);
      assert.deepEqual(await publish('first', {}), {}, `${label}: the old reader is ignored`);
      assert.deepEqual(await publish('second', modern), { checkout: 1 }, `${label}: new reader`);

      await browser.evaluate(() => featuresReact.unmount());
      assert.deepEqual(
        await listeners(),
        { first: 0, second: 0, hydrated: 0 },
        `${label}: unmount`,
      );
    }

    // The server decides differently from the definitions, so a client that guessed would differ.
    const server = createShop();
    server.publish({ ...modern, ...europe });
    const markup = renderToString(createElement(App, { features: server.scope }));
    const projection = serializeForHtml(projectFeatures(server.scope));
    const kept = await browser.evaluate(([sent, json]) => featuresReact.hydrate(sent, json), [
      markup,
      projection,
    ] as const);
    assert(kept, 'hydration kept the element of the server');
    assert.equal(markup, page('Buy now', 'eu eur', chat));
    assert.equal(await html(), markup, 'hydration kept the markup of the server');

    await publish('first', { ...modern, ...europe });
    await browser.evaluate(() => featuresReact.follow());
    assert.equal(await html(), markup, 'the local scope agrees with the server');
    assert.deepEqual(await publish('first', europe), { checkout: 1 }, 'live after hydration');
    assert.equal(await html(), page('Go to cart', 'eu eur', chat));
    await browser.evaluate(() => featuresReact.unmount());
    assert.deepEqual(await listeners(), { first: 0, second: 0, hydrated: 0 });

    const denied = await browser.evaluate(([sent, json]) => featuresReact.hydrateLate(sent, json), [
      renderToString(createElement(LatePage, { features: server.scope })),
      projection,
    ] as const);
    assert.equal(denied, true, 'a denial reaches a button that hydrates later');
    await browser.evaluate(() => featuresReact.unmount());

    await browser.evaluate(() => featuresReact.switchKey());
    assert.equal(await html(), 'region: eu', 'a component follows the key it shows now');
    await browser.evaluate(() => featuresReact.unmount());
    assert.deepEqual(errors, [], 'React reported nothing');
    console.log('features-react browser fixture: all checks passed');
  },
  [react()],
);
