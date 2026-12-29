import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { type Browser, chromium } from 'playwright-core';
import { createServer } from 'vite';
import type { Probe } from '../apps/ownership/src/feature';

interface OwnershipFixture {
  firstLog: Probe;
  secondLog: Probe;
  unmountFirst(): void;
}
declare global {
  interface Window {
    joinbudFixture: OwnershipFixture;
  }
}

// The development renderer is essential here. Production React omits the replay.
const server = await createServer({
  root: resolve('apps/ownership'),
  server: { host: '127.0.0.1', port: 0 },
  logLevel: 'warn',
  // A warm dependency cache can serve a truncated react-dom chunk on the next run.
  optimizeDeps: { force: true },
});
try {
  await server.listen();
  const address = server.httpServer?.address();
  assert(address && typeof address === 'object');
  const browser = await chromium.launch({
    headless: true,
    channel: process.env.CHROME_PATH ? undefined : 'chrome',
    executablePath: process.env.CHROME_PATH,
  });
  try {
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${address.port}`);
    const first = page.locator('#first'),
      second = page.locator('#second');
    await first.getByText('Count 1', { exact: true }).waitFor();
    await page.waitForFunction(
      () =>
        window.joinbudFixture.firstLog.activated >= 2 &&
        window.joinbudFixture.secondLog.activated >= 2,
    );
    const before = await page.evaluate(() => ({ ...window.joinbudFixture.firstLog }));
    assert.equal(before.activated - before.stopped, 1);
    assert.equal(before.disposed, 0);
    await first.getByRole('button', { name: 'Increment' }).click();
    await first.getByText('Count 2', { exact: true }).waitFor();
    await second.getByText('Count 1', { exact: true }).waitFor();
    assert.equal(
      await page.evaluate(() => window.joinbudFixture.firstLog.intermediateCalls),
      before.intermediateCalls,
    );
    await first.getByRole('button', { name: 'Change label' }).click();
    await first.getByText('Updated 2', { exact: true }).waitFor();
    await first.getByRole('button', { name: 'Open draft' }).click();
    await first.getByText('Waiting for draft', { exact: true }).waitFor();
    await first.getByRole('button', { name: 'Leave draft' }).click();
    assert.equal(await page.evaluate(() => window.joinbudFixture.firstLog.lazyActivated), 0);
    await first.getByRole('button', { name: 'Replace owner' }).click();
    await first.getByText('Count 1', { exact: true }).waitFor();
    await page.waitForFunction(() => window.joinbudFixture.firstLog.disposed === 1);
    await page.evaluate(() => window.joinbudFixture.unmountFirst());
    await page.waitForFunction(() => window.joinbudFixture.firstLog.disposed === 2);
    const result = await page.evaluate(() => ({
      first: window.joinbudFixture.firstLog,
      second: window.joinbudFixture.secondLog,
    }));
    assert.equal(result.first.activated, result.first.stopped);
    assert.equal(result.second.activated - result.second.stopped, 1);
    assert.equal(result.second.disposed, 0);
    assert.deepEqual(errors, []);
    console.log(
      'Chrome ' +
        browser.version() +
        ' verified Strict Mode replay, leaf-only update, abandoned first resolution, keyed replacement and independent roots.',
      result,
    );
    await routerFixture(browser);
  } finally {
    await browser.close();
  }
} finally {
  await server.close();
}

interface RouterFixture {
  log: string[];
  commits(): number;
  openGate(): void;
  releaseSlow(): void;
  nestedHref: string;
}
declare global {
  interface Window {
    routerFixture: RouterFixture;
  }
}

/** A-64, A-68 and A-75: the React router binding in Strict Mode with a Suspense outlet. */
async function routerFixture(browser: Browser) {
  // The fixture lives beside the router's browser tests, which do not install React. Resolve
  // React through the binding package so every import shares one realpath.
  const react = realpathSync(resolve('packages/react/node_modules/react'));
  const reactDom = realpathSync(resolve('apps/invoice/node_modules/react-dom'));
  const fixture = await createServer({
    root: resolve('packages/router/test-browser/react'),
    server: { host: '127.0.0.1', port: 0 },
    logLevel: 'warn',
    optimizeDeps: {
      force: true,
      noDiscovery: true,
      include: ['react', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'react-dom/client'],
    },
    resolve: {
      alias: [
        { find: /^react-dom(\/.*)?$/, replacement: `${reactDom}$1` },
        { find: /^react(\/.*)?$/, replacement: `${react}$1` },
      ],
    },
  });
  try {
    await fixture.listen();
    const address = fixture.httpServer?.address();
    assert(address && typeof address === 'object');
    const origin = `http://127.0.0.1:${address.port}`;
    const context = await browser.newContext();
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('http://external.test/**', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<title>External</title>' }),
    );
    await page.goto(`${origin}/`);
    await page.getByRole('heading', { name: 'Home' }).waitFor();
    const nav = page.locator('nav');
    const link = (name: string) => nav.getByRole('link', { name, exact: true });
    const commits = () => page.evaluate(() => window.routerFixture.commits());
    const current = (name: string) => link(name).getAttribute('aria-current');
    assert.equal(await page.title(), 'Home · Fixture');
    assert.equal(await current('Home'), 'page');
    assert.equal(await current('Long page'), null);

    // A-68: modified clicks and non-self targets keep native new-tab behavior.
    const before = await commits();
    for (const [name, modifiers] of [
      ['Item one', ['ControlOrMeta']],
      ['Long in new tab', []],
    ] as const) {
      const popup = context.waitForEvent('page');
      await link(name).click({ modifiers: [...modifiers] });
      await (await popup).close();
    }
    assert.equal(new URL(page.url()).pathname, '/');
    assert.equal(await commits(), before);

    // A-75: keyboard activation, current-page indication, focus target and title.
    await link('Long page').focus();
    await page.keyboard.press('Enter');
    await page.getByRole('heading', { name: 'Long page' }).waitFor();
    await page.waitForFunction(() => document.title === 'Long page · Fixture');
    assert.equal(new URL(page.url()).pathname, '/long');
    assert.equal(await current('Long page'), 'page');
    assert.equal(await current('Home'), null);
    assert.equal(
      await page.evaluate(() => document.activeElement?.textContent),
      'Long page',
      'focus moves to the route heading',
    );

    // A-68: a new entry starts at the top or its fragment; back restores the saved position.
    await page.evaluate(() => window.scrollTo(0, 1500));
    await page.waitForFunction(() => window.scrollY === 1500);
    await link('Home').click();
    await page.getByRole('heading', { name: 'Home' }).waitFor();
    assert.equal(await page.evaluate(() => window.scrollY), 0);
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Home');
    await page.goBack();
    await page.getByRole('heading', { name: 'Long page' }).waitFor();
    await page.waitForFunction(() => window.scrollY === 1500);
    await page.waitForFunction(() => document.title === 'Long page · Fixture');
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Long page');
    await page.goForward();
    await page.getByRole('heading', { name: 'Home' }).waitFor();
    await page.waitForFunction(() => window.scrollY === 0);
    await link('Section').click();
    await page.waitForFunction(() => location.hash === '#section');
    await page.waitForFunction(() => Math.abs(window.scrollY - 2500) < 50);

    // A-64: a navigation superseded while its lazy view loads never activates its services and
    // disposes once. Views load before commit, so the pending route renders nothing meanwhile.
    await link('Item one').click();
    await link('Item two').click();
    await page.waitForFunction(() => window.routerFixture.log.includes('dispose:1'));
    await page.evaluate(() => window.routerFixture.openGate());
    await page.getByRole('heading', { name: 'Item 2' }).waitFor();
    await page.waitForFunction(() => document.title === 'Item 2 · Fixture');
    await link('Home').click();
    await page.getByRole('heading', { name: 'Home' }).waitFor();
    await page.waitForFunction(() => window.routerFixture.log.includes('dispose:2'));
    const lifecycle = await page.evaluate(() => [...window.routerFixture.log]);
    const count = (entry: string) => lifecycle.filter((e) => e === entry).length;
    assert.equal(count('activate:1'), 0, 'the abandoned route never activated');
    assert.equal(count('dispose:1'), 1);
    assert.equal(count('dispose:2'), 1);
    assert(count('activate:2') >= 1);
    assert.equal(count('activate:2'), count('deactivate:2'));

    // A-64: a committed view that suspends on use() is abandoned before it renders: its route
    // services never activate and dispose once, even after the data arrives.
    const diagnostics: string[] = [];
    page.on('console', (m) => diagnostics.push(m.text()));
    await link('Slow').click();
    await page.getByText('Loading route').waitFor();
    assert.equal(new URL(page.url()).pathname, '/slow');
    await link('Home').click();
    await page.getByRole('heading', { name: 'Home' }).waitFor();
    await page.waitForFunction(() => window.routerFixture.log.includes('dispose:slow'));
    await page.evaluate(() => window.routerFixture.releaseSlow());
    await page.waitForTimeout(100);
    const slowLog = await page.evaluate(() => [...window.routerFixture.log]);
    assert.equal(slowLog.filter((e) => e === 'activate:slow').length, 0);
    assert.equal(slowLog.filter((e) => e === 'dispose:slow').length, 1);

    // The first view, left before its passive effects run, has no owner to hold. That must not
    // crash the application. Later views are safe: React runs their effects with the commit.
    const hop = await context.newPage();
    const hopErrors: string[] = [];
    hop.on('pageerror', (e) => hopErrors.push(e.message));
    await hop.goto(`${origin}/hop`);
    await hop.waitForFunction(() => location.pathname === '/');
    await hop.waitForTimeout(100);
    assert.deepEqual(hopErrors, [], 'leaving the first view at once does not throw');
    await hop.getByRole('heading', { name: 'Home' }).waitFor();
    await hop.close();

    // A-75: a named-outlet inspector opens and closes by keyboard; focus moves into it and
    // returns to its opener.
    await link('Doc').click();
    await page.getByRole('heading', { name: 'Doc 7' }).waitFor();
    const opener = page.getByRole('link', { name: 'Open inspector' });
    await opener.focus();
    await page.keyboard.press('Enter');
    const inspector = page.getByRole('complementary', { name: 'Inspector' });
    await inspector.getByRole('heading', { name: 'Inspector summary' }).waitFor();
    await page.waitForFunction(() => document.activeElement?.textContent === 'Inspector summary');
    await inspector.getByRole('link', { name: 'Close inspector' }).focus();
    await page.keyboard.press('Enter');
    await inspector.waitFor({ state: 'detached' });
    await page.waitForFunction(() => document.activeElement?.textContent === 'Open inspector');
    assert.equal(new URL(page.url()).search, '');

    // A-67: a nested named-outlet URL opened directly and reloaded rebuilds the same tree and
    // keeps its canonical URL.
    const nested = await page.evaluate(() => window.routerFixture.nestedHref);
    for (const load of [() => page.goto(`${origin}${nested}`), () => page.reload()]) {
      await load();
      await page.getByRole('heading', { name: 'Doc 7' }).waitFor();
      await page.getByRole('heading', { name: 'Inspector summary' }).waitFor();
      await page.locator('#notes').waitFor();
      assert.equal(page.url(), `${origin}${nested}`);
      assert.equal(await page.title(), 'Doc 7 · Fixture');
    }
    // An inspector branch the route tree does not declare fails without echoing its value.
    const unknown = nested.replace(
      encodeURIComponent('"notes"]'),
      encodeURIComponent('"secret-token"]'),
    );
    assert.notEqual(unknown, nested);
    await page.goto(`${origin}${unknown}`);
    await page.waitForTimeout(300);
    await page.goto(`${origin}/`);
    await page.getByRole('heading', { name: 'Home' }).waitFor();

    // A-75: route error text carries the code and key, not the query value.
    await link('Bad page').click();
    const alert = await page.getByRole('alert').textContent();
    assert(alert?.includes('invalid-query'), alert ?? '');
    assert(!alert?.includes('secret-value'), 'route error must omit query values');
    assert.equal(new URL(page.url()).pathname, '/');

    // A-68: an ordinary external link performs a document navigation.
    await nav.getByRole('link', { name: 'External' }).click();
    await page.waitForURL('http://external.test/');
    for (const text of [...errors, ...diagnostics])
      assert(!/secret-value|secret-token/.test(text), `diagnostic leaked a value: ${text}`);
    // The only page error is the undeclared branch, reported by code and outlet name.
    assert.deepEqual(errors, ['unmatched-outlet: notes']);
    await context.close();
    console.log(
      'Chrome verified router links (aria-current, keyboard, modified/new-tab/external), title, focus, scroll restore, a superseded lazy route, an abandoned suspended view, a keyboard inspector outlet and a reloaded nested outlet URL.',
      lifecycle,
    );
  } finally {
    await fixture.close();
  }
}
