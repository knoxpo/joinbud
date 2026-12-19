import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, type Locator } from 'playwright-core';
import { createServer } from 'vite';
import type {} from '../tests/fixtures/forms/driver.js';

const repo = resolve(import.meta.dir, '..');
const invoice = resolve(repo, 'apps/invoice');
const fixture = mkdtempSync(join(tmpdir(), 'joinbud-choices-'));
let server: Awaited<ReturnType<typeof createServer>> | undefined;

async function focused(locator: Locator) {
  assert.equal(await locator.evaluate((element) => element === document.activeElement), true);
}

try {
  cpSync(resolve(repo, 'tests/fixtures/forms'), fixture, { recursive: true });
  symlinkSync(resolve(invoice, 'node_modules'), resolve(fixture, 'node_modules'), 'junction');
  const { renderFixture } = await import(pathToFileURL(resolve(fixture, 'ssr.tsx')).href);
  const { html, startedRequests } = renderFixture();
  assert.equal(startedRequests, false);
  assert.match(html, /role|aria-label/);
  assert.match(html, />saved</);
  assert.match(html, /<optgroup.*Currencies/);
  assert.match(html, /<th scope="row">Billing<\/th>/);

  server = await createServer({
    root: fixture,
    configFile: false,
    server: { host: '127.0.0.1', port: 0, fs: { allow: [repo, fixture] } },
    logLevel: 'warn',
  });
  await server.listen();
  const address = server.httpServer?.address();
  assert(address && typeof address === 'object');
  const browser = await chromium.launch({
    channel: process.env.CHROME_PATH ? undefined : 'chrome',
    executablePath: process.env.CHROME_PATH,
    headless: true,
  });
  try {
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${address.port}`);
    await page.waitForFunction(() => window.choicesFixture?.lookingUp());
    const customer = page.getByRole('button', { name: 'Customer', exact: true });
    await customer.click();
    const search = page.getByRole('searchbox', { name: 'Search choices' });
    await focused(search);
    await search.fill('old');
    await page.waitForFunction(() => window.choicesFixture.searching('old'));
    await search.fill('new');
    await page.waitForFunction(() => window.choicesFixture.searching('new'));
    assert.equal(await page.evaluate(() => window.choicesFixture.searchAborted('old')), true);
    assert.equal(await page.evaluate(() => window.choicesFixture.lookupAborted()), false);
    await page.evaluate(() => {
      window.choicesFixture.finishLookup([
        { value: 'saved', label: 'Saved Customer', data: { tier: 'VIP' } },
      ]);
      window.choicesFixture.finishSearch('new', [
        {
          id: 'teams',
          label: 'Teams',
          children: [
            {
              value: 'parent',
              label: 'Parent Team',
              subtitle: 'Regional account',
              data: { tier: 'Gold' },
              children: [{ value: 'child', label: 'Child Team' }],
            },
          ],
        },
      ]);
      window.choicesFixture.finishSearch('old', [{ value: 'stale', label: 'Stale Team' }]);
    });
    await customer.getByText('Saved Customer').waitFor();
    assert.equal(
      await customer.locator('[data-prefix="saved"][data-placement="trigger"]').count(),
      1,
    );
    assert.equal(await customer.locator('[data-tier="saved"]').textContent(), 'VIP');

    const group = page.getByRole('treeitem', { name: 'Teams', exact: true });
    await group.waitFor();
    await search.press('ArrowDown');
    await focused(group);
    await group.press('Enter');
    assert.equal(await page.evaluate(() => window.choicesFixture.value().customer), 'saved');
    await group.press('ArrowRight');
    const parent = page.getByRole('treeitem', { name: 'Parent Team', exact: true });
    await parent.waitFor();
    assert.equal(await page.getByText('Stale Team').count(), 0);
    assert.equal(await parent.getByText('Regional account').count(), 1);
    assert.equal(await parent.locator('[data-prefix="parent"][data-placement="list"]').count(), 1);
    assert.equal(await parent.locator('[data-tier="parent"]').textContent(), 'Gold');
    await focused(parent);
    await parent.press('ArrowRight');
    const child = page.getByRole('treeitem', { name: 'Child Team', exact: true });
    await child.waitFor();
    assert.equal(await page.evaluate(() => window.choicesFixture.value().customer), 'saved');
    await parent.press('ArrowRight');
    await focused(child);
    await child.press('ArrowLeft');
    await focused(parent);
    await parent.press('Enter');
    await focused(customer);
    assert.equal(await page.evaluate(() => window.choicesFixture.value().customer), 'parent');
    assert.equal(await page.getByRole('tree').count(), 0);

    await customer.click();
    await search.fill('retry');
    await page.waitForFunction(() => window.choicesFixture.searching('retry'));
    await page.evaluate(() => window.choicesFixture.failSearch('retry'));
    await page.getByText('Could not load choices.').waitFor();
    assert.equal(await page.evaluate(() => window.choicesFixture.value().customer), 'parent');
    await customer.getByText('Parent Team').waitFor();
    await page.getByRole('button', { name: 'Retry', exact: true }).click();
    await focused(search);
    await page.waitForFunction(() => window.choicesFixture.searchAttempts('retry') === 2);
    await page.evaluate(() =>
      window.choicesFixture.finishSearch('retry', [
        { value: 'retry-result', label: 'Retry Result' },
      ]),
    );
    await page.getByRole('treeitem', { name: 'Retry Result' }).waitFor();
    await search.press('Escape');
    await focused(customer);
    await page.evaluate(() => window.choicesFixture.readonlyCustomer());
    await customer.click();
    assert.equal(await page.getByRole('tree').count(), 0);

    const capped = page.getByRole('button', { name: 'Tags', exact: true });
    const wrapped = page.getByRole('button', { name: 'Wrapped tags', exact: true });
    await capped.getByText('more selected', { exact: false }).waitFor();
    assert((await capped.locator('[data-choice-chip][data-clipped]').count()) > 0);
    assert.equal(await wrapped.locator('[data-choice-chip][data-clipped]').count(), 0);
    const clipped = await capped.locator('[data-choice-chip][data-clipped]').count();
    await capped.evaluate((element) => {
      const container = element.parentElement?.parentElement?.parentElement;
      if (container) container.style.width = '410px';
    });
    const cappedId = await capped.getAttribute('id');
    assert(cappedId);
    await page.waitForFunction(
      ({ cappedId, clipped }) => {
        const root = document.getElementById(cappedId);
        return (
          root !== null &&
          root.querySelectorAll('[data-choice-chip][data-clipped]').length < clipped
        );
      },
      { cappedId, clipped },
    );

    const currency = page.getByRole('combobox', { name: 'Currency', exact: true });
    assert.equal(await currency.locator('optgroup').count(), 1);
    await currency.selectOption('INR');
    assert.equal(await page.evaluate(() => window.choicesFixture.value().currency), 'INR');

    const contact = page.getByRole('radiogroup', { name: 'Contact method' });
    await contact.getByRole('radio', { name: 'Phone' }).check();
    assert.equal(await page.evaluate(() => window.choicesFixture.value().contact), 'phone');

    const rating = page.getByRole('table', { name: 'Rating' });
    await rating.getByRole('radio', { name: 'Billing: Read' }).check();
    await rating.getByRole('radio', { name: 'Billing: Write' }).check();
    assert.deepEqual(await page.evaluate(() => window.choicesFixture.value().rating), {
      billing: 'write',
    });
    assert.equal(await rating.getByRole('radio', { name: 'Support: Read' }).isDisabled(), true);
    await page.waitForFunction(() => window.choicesFixture.matrixLoading());
    await page.getByText('Loading matrix choices…').waitFor();
    await page.evaluate(() => window.choicesFixture.finishMatrix());
    const permissions = page.getByRole('table', { name: 'Permissions' });
    await permissions.getByRole('checkbox', { name: 'Billing: Read' }).check();
    await permissions.getByRole('checkbox', { name: 'Billing: Write' }).check();
    assert.deepEqual(await page.evaluate(() => window.choicesFixture.value().permissions), {
      billing: ['read', 'write'],
    });
    await permissions.getByRole('checkbox', { name: 'Billing: Read' }).uncheck();
    await permissions.getByRole('checkbox', { name: 'Billing: Write' }).uncheck();
    assert.deepEqual(await page.evaluate(() => window.choicesFixture.value().permissions), {});
    await page.evaluate(() => window.choicesFixture.disableMatrix());
    assert.equal(
      await permissions.getByRole('checkbox', { name: 'Billing: Read' }).isDisabled(),
      true,
    );
    assert.deepEqual(errors, []);
    console.log(
      `Chrome ${browser.version()} passed choice lookup, keyboard tree, chip overflow and matrix checks.`,
    );
  } finally {
    await browser.close();
  }
} finally {
  await server?.close();
  rmSync(fixture, { recursive: true, force: true });
}
