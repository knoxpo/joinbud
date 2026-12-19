import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const repo = resolve(import.meta.dir, '..');
const source = resolve(repo, 'tests/fixtures/forms');
const fixture = realpathSync(mkdtempSync(join(tmpdir(), 'joinbud-date-')));
let server: Awaited<ReturnType<typeof createServer>> | undefined;

try {
  for (const file of ['date.html', 'date.tsx']) cpSync(join(source, file), join(fixture, file));
  symlinkSync(
    resolve(repo, 'apps/invoice/node_modules'),
    join(fixture, 'node_modules'),
    'junction',
  );
  server = await createServer({
    root: fixture,
    cacheDir: join(fixture, '.vite'),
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
    const page = await browser.newPage({
      locale: 'en-US',
      timezoneId: 'America/Los_Angeles',
      viewport: { width: 340, height: 720 },
    });
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${address.port}/date.html`);

    const date = page.getByRole('textbox', { name: 'Service date' });
    const open = page.getByRole('button', { name: 'Open calendar' });
    const dialog = page.getByRole('dialog', { name: 'Choose date' });
    const previous = dialog.getByRole('button', { name: 'Previous month' });
    const next = dialog.getByRole('button', { name: 'Next month' });
    const month = dialog.getByRole('button', { name: 'Month', exact: true });
    const year = dialog.getByRole('button', { name: 'Year', exact: true });
    const monthChoices = dialog.getByRole('listbox', { name: 'Month', exact: true });
    const yearChoices = dialog.getByRole('listbox', { name: 'Year', exact: true });
    const yearSearch = dialog.getByRole('searchbox', { name: 'Search years', exact: true });
    const day = (iso: string) => dialog.locator(`[data-joinbud-date-day="${iso}"]`);
    const committed = page.getByLabel('Committed date');
    const saved = page.getByLabel('Saved date');
    const submit = page.getByRole('button', { name: 'Submit date' });

    assert.equal(await date.getAttribute('placeholder'), 'DD/MM/YYYY');
    assert.equal(await date.inputValue(), '29/02/2024');
    assert.equal(await committed.textContent(), '2024-02-29');
    await open.click();
    await dialog.waitFor();
    const bounds = await dialog.boundingBox();
    assert(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 340, 'Calendar fits the viewport');
    assert.equal(await previous.isDisabled(), true);
    assert.equal(await day('2024-02-27').isDisabled(), true);
    assert.equal(await day('2024-02-28').isEnabled(), true);
    assert.equal(await day('2024-02-29').evaluate((node) => node === document.activeElement), true);
    assert.equal(await month.textContent(), 'February');
    assert.equal(await year.textContent(), '2024');
    await month.press('ArrowDown');
    await monthChoices.waitFor();
    assert.deepEqual(
      await monthChoices
        .getByRole('option')
        .evaluateAll((options) =>
          options
            .filter((option) => option.getAttribute('aria-disabled') !== 'true')
            .map((option) => option.getAttribute('aria-label')),
        ),
      ['February', 'March'],
    );
    await monthChoices.press('Escape');
    await monthChoices.waitFor({ state: 'hidden' });

    await year.press('ArrowDown');
    await yearChoices.getByRole('option', { name: '2024', exact: true }).waitFor();
    await yearSearch.fill('2025');
    assert.equal(await yearChoices.getByRole('option').count(), 0);
    await yearSearch.press('Enter');
    await dialog.getByRole('grid', { name: 'February 2024', exact: true }).waitFor();
    assert.equal(await saved.textContent(), '');
    assert.equal(await committed.textContent(), '2024-02-29');

    await month.press('ArrowDown');
    await monthChoices.getByRole('option', { name: 'March', exact: true }).click();
    await dialog.getByRole('grid', { name: 'March 2024', exact: true }).waitFor();
    assert.equal(await date.inputValue(), '29/02/2024');
    assert.equal(await next.isDisabled(), true);
    assert.equal(await day('2024-03-03').isDisabled(), true);
    await day('2024-03-02').click();
    assert.equal(await date.inputValue(), '02/03/2024');
    assert.equal(await committed.textContent(), '2024-03-02');

    const readOnly = page.getByRole('button', { name: 'Toggle read-only' });
    const clear = page.getByRole('button', { name: 'Clear date' });
    await readOnly.click();
    assert.equal(await date.isEditable(), false);
    if (await open.count()) await open.evaluate((node) => (node as HTMLButtonElement).click());
    if (await clear.count()) await clear.evaluate((node) => (node as HTMLButtonElement).click());
    assert.equal(await dialog.count(), 0);
    assert.equal(await date.inputValue(), '02/03/2024');
    assert.equal(await committed.textContent(), '2024-03-02');
    await readOnly.click();

    const disable = page.getByRole('button', { name: 'Toggle disabled' });
    await disable.click();
    assert.equal(await date.isDisabled(), true);
    if (await open.count()) await open.evaluate((node) => (node as HTMLButtonElement).click());
    assert.equal(await dialog.count(), 0);
    assert.equal(await date.inputValue(), '02/03/2024');
    assert.equal(await committed.textContent(), '2024-03-02');
    await disable.click();

    const reset = page.getByRole('button', { name: 'Reset date' });
    await clear.click();
    assert.equal(await date.inputValue(), '');
    assert.equal(await committed.textContent(), '');
    await reset.click();
    assert.equal(await date.inputValue(), '29/02/2024');
    assert.equal(await page.getByLabel('Date edits').textContent(), 'clean');

    await date.press('ControlOrMeta+A');
    await date.pressSequentially('010');
    assert.equal(await date.inputValue(), '01/0');
    assert.deepEqual(
      await date.evaluate((node) => {
        const input = node as HTMLInputElement;
        return [input.selectionStart, input.selectionEnd];
      }),
      [4, 4],
    );
    assert.equal(await committed.textContent(), '2024-02-29');
    await date.press('Backspace');
    assert.equal((await date.inputValue()).replaceAll('/', ''), '01');
    assert.equal(await committed.textContent(), '2024-02-29');
    await date.pressSequentially('032024');
    assert.equal(await date.inputValue(), '01/03/2024');
    assert.equal(await committed.textContent(), '2024-03-01');

    await date.evaluate((node) => (node as HTMLInputElement).setSelectionRange(2, 3));
    await date.press('Delete');
    assert.equal(await date.inputValue(), '01/03/2024');
    assert.equal(await date.evaluate((node) => (node as HTMLInputElement).selectionStart), 2);
    assert.equal(await committed.textContent(), '2024-03-01');
    await date.press('Delete');
    assert.equal((await date.inputValue()).replaceAll('/', ''), '0132024');
    assert.equal(await committed.textContent(), '2024-03-01');

    await date.fill('02032024');
    assert.equal(await date.inputValue(), '02/03/2024');
    assert.equal(await committed.textContent(), '2024-03-02');

    await date.fill('01/03/2024');
    assert.equal(await date.inputValue(), '01/03/2024');
    assert.equal(await committed.textContent(), '2024-03-01');
    await date.fill('020320245');
    assert.equal(await committed.textContent(), '2024-03-01');
    assert.equal(await date.getAttribute('aria-invalid'), 'true');
    for (const invalid of ['2024-02-29', '02/29/2024', '29-02-2024', '30/02/2024', '03/03/2024']) {
      await date.fill(invalid);
      assert.equal(await date.inputValue(), invalid);
      assert.equal(await committed.textContent(), '2024-03-01');
      assert.equal(await date.getAttribute('aria-invalid'), 'true');
    }
    await submit.click();
    await page.waitForFunction(
      () => document.activeElement?.getAttribute('aria-invalid') === 'true',
    );
    assert.equal(await date.evaluate((node) => node === document.activeElement), true);
    assert.equal(await date.inputValue(), '03/03/2024');
    assert.equal(await committed.textContent(), '2024-03-01');
    assert.equal(await saved.textContent(), '');
    await date.fill('29/02/');
    await reset.click();
    assert.equal(await date.inputValue(), '29/02/2024');
    assert.equal(await committed.textContent(), '2024-02-29');
    assert.notEqual(await date.getAttribute('aria-invalid'), 'true');

    await date.fill('29/02/');
    assert.equal(await date.getAttribute('aria-invalid'), 'true');
    const toggleFormat = page.getByRole('button', { name: 'Toggle date format' });
    await toggleFormat.click();
    assert.equal(await date.getAttribute('placeholder'), 'MM.DD.YYYY');
    assert.equal(await date.inputValue(), '02.29.2024');
    assert.equal(await committed.textContent(), '2024-02-29');
    assert.notEqual(await date.getAttribute('aria-invalid'), 'true');
    assert.equal(await page.getByLabel('Date edits').textContent(), 'clean');
    await toggleFormat.click();
    assert.equal(await date.inputValue(), '29/02/2024');

    await date.fill('28/02/2024');
    await submit.click();
    await saved.filter({ hasText: '2024-02-28' }).waitFor();
    assert.equal(await date.inputValue(), '28/02/2024');
    assert.deepEqual(errors, []);
    console.log(
      `Chrome ${browser.version()} passed date auto-formatting, caret edits, ISO submission, date ranges, locked fields and reset checks.`,
    );
  } finally {
    await browser.close();
  }
} finally {
  await server?.close();
  rmSync(fixture, { recursive: true, force: true });
}
