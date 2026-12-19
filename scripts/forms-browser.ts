import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { routeControls } from './route-controls';

const server = await createServer({
  root: resolve('apps/invoice'),
  cacheDir: resolve('apps/invoice/node_modules/.vite-forms-browser'),
  server: { host: '127.0.0.1', port: 0 },
  logLevel: 'warn',
});
try {
  await server.listen();
  const address = server.httpServer?.address();
  assert(address && typeof address === 'object');
  const browser = await chromium.launch({
    channel: process.env.CHROME_PATH ? undefined : 'chrome',
    executablePath: process.env.CHROME_PATH,
    headless: true,
  });
  try {
    await routeControls(browser);
    const page = await browser.newPage({ locale: 'en-US', timezoneId: 'UTC' });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.clock.setFixedTime('2026-12-18T12:00:00Z');
    await page.goto(`http://127.0.0.1:${address.port}`);
    const first = page.getByRole('group', { name: 'Line 1', exact: true });
    const second = page.getByRole('group', { name: 'Line 2', exact: true });
    const handle = '[data-joinbud-drag-handle]';
    const materialsId = await second
      .getByLabel('Item', { exact: true })
      .getAttribute('data-joinbud-field');
    const adjustmentId = await second
      .getByLabel('Reason', { exact: true })
      .getAttribute('data-joinbud-field');
    assert(materialsId && adjustmentId);
    await second.locator(handle).dragTo(first, { targetPosition: { x: 70, y: 22 } });
    assert.equal(
      await first.getByLabel('Item', { exact: true }).getAttribute('data-joinbud-field'),
      materialsId,
    );
    assert.equal(
      await first.getByLabel('Reason', { exact: true }).getAttribute('data-joinbud-field'),
      adjustmentId,
    );
    assert.equal(
      await first.getByLabel('Reason', { exact: true }).inputValue(),
      'Deliver to the loading bay',
    );
    assert.equal(await second.getByLabel('Reason', { exact: true }).count(), 0);
    await first.locator(handle).press('ArrowDown');
    assert.equal(
      await second.getByLabel('Item', { exact: true }).getAttribute('data-joinbud-field'),
      materialsId,
    );
    assert.equal(
      await second.getByLabel('Reason', { exact: true }).inputValue(),
      'Deliver to the loading bay',
    );
    assert.equal(
      await second.locator(handle).evaluate((node) => document.activeElement === node),
      true,
    );
    assert.equal(
      await page.locator('[data-joinbud-dragging], [data-joinbud-drop-position]').count(),
      0,
    );
    await second.getByRole('button', { name: 'Remove line', exact: true }).click();

    const customer = page.getByLabel('Customer', { exact: true });
    const save = page.getByRole('button', { name: 'Save invoice' });
    await page.getByText('Customer details', { exact: true }).click();
    await save.click();
    await page.waitForFunction(
      () => document.activeElement?.getAttribute('aria-invalid') === 'true',
    );
    assert.equal(await customer.evaluate((input) => input === document.activeElement), true);
    assert.equal(
      await customer.evaluate(
        (input) =>
          document.getElementById(input.getAttribute('aria-describedby') ?? '')?.textContent,
      ),
      'Enter a customer name',
    );
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.imeSetComposition', { text: '田', selectionStart: 1, selectionEnd: 1 });
    assert.equal(await customer.inputValue(), '田');
    assert.equal(await page.getByLabel('Model customer').textContent(), '');
    await cdp.send('Input.insertText', { text: '田中' });
    assert.equal(await page.getByLabel('Model customer').textContent(), '田中');
    const quantity = page.getByLabel('Quantity', { exact: true }).first();
    await quantity.fill('-');
    assert.equal(await quantity.inputValue(), '-');
    assert.equal(await page.getByLabel('First quantity').textContent(), '2');
    await save.click();
    await page.waitForFunction(
      () => document.activeElement?.getAttribute('aria-invalid') === 'true',
    );
    assert.equal(await quantity.evaluate((el) => el === document.activeElement), true);
    assert.equal(await page.getByLabel('Saved invoice lines').count(), 0);
    await quantity.fill('');
    assert.equal(await page.getByLabel('First quantity').textContent(), 'empty');
    await save.click();
    await page.waitForFunction(
      () => document.activeElement?.getAttribute('inputmode') === 'decimal',
    );
    await quantity.fill('1.5');
    const items = page.getByLabel('Item', { exact: true });
    const originalItem = await items.first().getAttribute('data-joinbud-field');
    assert(originalItem);
    const moreActions = page.getByText('More row actions', { exact: true });
    await moreActions.click();
    for (const [add, remove, index] of [
      ['Add first row', 'Remove first row', 0],
      ['Insert second row', 'Remove second row', 1],
      ['Insert second row', 'Remove last row', 1],
    ] as const) {
      await page.getByRole('button', { name: add, exact: true }).click();
      assert.equal(await items.count(), 2);
      assert.equal(await items.nth(index).inputValue(), '');
      assert.equal(await items.nth(index).evaluate((el) => el === document.activeElement), true);
      await page.getByRole('button', { name: remove, exact: true }).click();
      assert.equal(await items.count(), 1);
      assert.equal(await items.first().getAttribute('data-joinbud-field'), originalItem);
    }
    await moreActions.click();
    await page.getByRole('button', { name: 'Add line' }).click();
    const travel = second.getByLabel('Item', { exact: true });
    assert.equal(await travel.evaluate((el) => el === document.activeElement), true);
    await travel.fill('Travel');
    const travelQuantity = second.getByLabel('Quantity', { exact: true });
    await save.click();
    await page.getByText('Enter a positive quantity', { exact: true }).waitFor();
    assert.equal(await travelQuantity.evaluate((el) => el === document.activeElement), true);
    assert.equal(await page.getByLabel('Saved invoice lines').count(), 0);
    await travelQuantity.fill('3');

    await second.getByRole('button', { name: 'Add adjustment' }).click();
    const reason = second.getByLabel('Reason', { exact: true });
    assert.equal(await reason.evaluate((el) => el === document.activeElement), true);
    await reason.fill('Rush preparation');
    const travelFieldId = await travel.getAttribute('data-joinbud-field');
    const reasonFieldId = await reason.getAttribute('data-joinbud-field');
    assert(travelFieldId && reasonFieldId);
    await second.getByRole('button', { name: 'Move line up' }).click();
    assert.equal(await first.getByLabel('Item').getAttribute('data-joinbud-field'), travelFieldId);
    assert.equal(
      await first.getByLabel('Reason').getAttribute('data-joinbud-field'),
      reasonFieldId,
    );
    assert.equal(await first.getByLabel('Reason').inputValue(), 'Rush preparation');
    await second.getByRole('button', { name: 'Remove line' }).click();
    assert.equal(await page.getByLabel('Item', { exact: true }).inputValue(), 'Travel');
    assert.equal(
      await page.getByLabel('Item', { exact: true }).evaluate((e) => e === document.activeElement),
      true,
    );
    await page.getByLabel('Paid', { exact: true }).focus();
    await page.keyboard.press('Space');
    await page.getByLabel('Post', { exact: true }).check();
    const currency = page.getByLabel('Currency');
    assert.equal(
      await currency.evaluate((input) =>
        input.closest('[data-invoice-widget]')?.getAttribute('data-invoice-widget'),
      ),
      'select',
    );
    assert.equal(
      await currency.evaluate((input) => {
        const field = input.closest('.joinbud-field');
        return field && getComputedStyle(field).display;
      }),
      'grid',
    );
    await currency.selectOption('USD');
    await page.getByRole('button', { name: 'Tags', exact: true }).click();
    await page.getByRole('option', { name: 'Priority', exact: true }).click();
    await page.getByRole('option', { name: 'Client', exact: true }).click();
    await page.keyboard.press('Escape');
    assert.equal(
      (await page.getByLabel('Payment').textContent())?.replace(/\s+/g, ' ').trim(),
      'paid post USD Priority,Client',
    );
    const due = page.getByRole('textbox', { name: 'Due date', exact: true });
    assert.equal(await due.inputValue(), '');
    assert.equal(await due.getAttribute('placeholder'), 'DD/MM/YYYY');
    assert.equal(
      await due.evaluate((node) => {
        const control = node.closest('[data-joinbud-date-control]');
        return control && getComputedStyle(control).minBlockSize;
      }),
      '40px',
    );
    await due.pressSequentially('20122026');
    assert.equal(await due.inputValue(), '20/12/2026');
    await page.getByRole('button', { name: 'Clear date', exact: true }).click();
    assert.equal(await due.inputValue(), '');
    const openCalendar = page.getByRole('button', { name: 'Open calendar', exact: true });
    const calendar = page.getByRole('dialog', { name: 'Choose date', exact: true });
    const month = calendar.getByRole('button', { name: 'Month', exact: true });
    const year = calendar.getByRole('button', { name: 'Year', exact: true });
    const monthChoices = calendar.getByRole('listbox', { name: 'Month', exact: true });
    const yearChoices = calendar.getByRole('listbox', { name: 'Year', exact: true });
    const yearSearch = calendar.getByRole('searchbox', { name: 'Search years', exact: true });
    await openCalendar.press('Enter');
    await calendar.getByRole('grid', { name: 'December 2026', exact: true }).waitFor();
    assert.equal(await openCalendar.getAttribute('aria-expanded'), 'true');
    assert.equal(await month.textContent(), 'December');
    assert.equal(await year.textContent(), '2026');
    await calendar.getByRole('button', { name: 'Next month', exact: true }).click();
    await calendar.getByRole('grid', { name: 'January 2027', exact: true }).waitFor();
    await calendar.getByRole('button', { name: 'Previous month', exact: true }).click();
    await calendar.getByRole('grid', { name: 'December 2026', exact: true }).waitFor();

    const friday = calendar.locator('[data-joinbud-date-day="2026-12-18"]');
    const saturday = calendar.locator('[data-joinbud-date-day="2026-12-19"]');
    const sunday = calendar.locator('[data-joinbud-date-day="2026-12-20"]');
    await friday.press('ArrowRight');
    assert.equal(await saturday.evaluate((day) => day === document.activeElement), true);
    await page.keyboard.press('ArrowRight');
    assert.equal(await sunday.evaluate((day) => day === document.activeElement), true);

    await year.press('ArrowDown');
    await yearChoices.waitFor();
    assert.equal(await yearSearch.getAttribute('inputmode'), 'numeric');
    assert.equal(await yearSearch.evaluate((input) => input === document.activeElement), true);
    await yearSearch.fill('42');
    await calendar.getByRole('grid', { name: 'December 2026', exact: true }).waitFor();
    await yearSearch.press('Enter');
    await calendar.getByRole('grid', { name: 'December 42', exact: true }).waitFor();
    await yearChoices.waitFor({ state: 'hidden' });
    assert.equal(await year.textContent(), '0042');
    assert.equal(await year.evaluate((button) => button === document.activeElement), true);

    await year.press('Enter');
    assert.equal(await yearSearch.inputValue(), '');
    await yearSearch.fill('19');
    await yearSearch.press('Escape');
    await yearChoices.waitFor({ state: 'hidden' });
    await calendar.getByRole('grid', { name: 'December 42', exact: true }).waitFor();
    assert.equal(await year.evaluate((button) => button === document.activeElement), true);

    await year.press('ArrowDown');
    assert.equal(await yearSearch.inputValue(), '');
    await yearSearch.fill('2048');
    const listedYear = yearChoices.getByRole('option', { name: '2048', exact: true });
    await listedYear.waitFor();
    await yearSearch.press('ArrowDown');
    assert.equal(await listedYear.evaluate((option) => option === document.activeElement), true);
    await page.keyboard.press('Enter');
    await calendar.getByRole('grid', { name: 'December 2048', exact: true }).waitFor();
    await yearChoices.waitFor({ state: 'hidden' });
    await month.press('ArrowDown');
    await monthChoices.getByRole('option', { name: 'June', exact: true }).click();
    await calendar.getByRole('grid', { name: 'June 2048', exact: true }).waitFor();
    assert.equal(await month.textContent(), 'June');
    assert.equal(await year.textContent(), '2048');
    assert.equal(await due.inputValue(), '');
    assert.equal(await page.getByLabel('Saved due date').count(), 0);

    const selectedDue = '2048-06-20';
    const displayedDue = '20/06/2048';
    const selectedDay = calendar.locator(`[data-joinbud-date-day="${selectedDue}"]`);
    await selectedDay.press('Enter');
    await calendar.waitFor({ state: 'hidden' });
    assert.equal(await due.inputValue(), displayedDue);
    assert.equal(await openCalendar.evaluate((button) => button === document.activeElement), true);

    await openCalendar.click();
    await calendar
      .getByRole('gridcell', { selected: true })
      .locator(`[data-joinbud-date-day="${selectedDue}"]`)
      .waitFor();
    await selectedDay.press('Escape');
    await calendar.waitFor({ state: 'hidden' });
    assert.equal(await openCalendar.evaluate((button) => button === document.activeElement), true);
    assert.equal(await due.inputValue(), displayedDue);
    await page.getByLabel('Attachments', { exact: true }).setInputFiles({
      name: 'invoice.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('invoice'),
    });
    await page.getByRole('button', { name: 'Hide attachments' }).click();
    assert.equal(await page.getByLabel('Attachments', { exact: true }).count(), 0);
    assert.equal(await page.getByLabel('Attachment names').textContent(), 'invoice.txt');
    await page.getByRole('button', { name: 'Show attachments' }).click();
    const initialUrl = page.url();
    await page.getByRole('link', { name: 'Inspect invoice' }).click();
    await page.getByRole('heading', { name: 'Inspector for invoice' }).waitFor();
    const panelUrl = page.url();
    assert.notEqual(panelUrl, initialUrl);
    const retainedInput = await customer.elementHandle();
    assert(retainedInput);
    await page.getByRole('link', { name: 'Invoice list' }).click();
    await page.getByText('denied', { exact: true }).waitFor();
    assert.equal(page.url(), panelUrl);
    assert.equal(await customer.inputValue(), '田中');
    assert.equal(await retainedInput.evaluate((el) => el.isConnected), true);
    await page.goBack();
    await page.waitForURL(initialUrl);
    await page
      .getByRole('heading', { name: 'Inspector for invoice' })
      .waitFor({ state: 'detached' });
    assert.equal(await customer.inputValue(), '田中');
    await save.click();
    await page.getByText('Saved 田中 with 1 line', { exact: true }).waitFor();
    assert.equal(await page.getByLabel('Saved due date').textContent(), selectedDue);
    assert.deepEqual(
      JSON.parse((await page.getByLabel('Saved invoice lines').textContent()) ?? ''),
      [{ item: 'Travel', quantity: 3, adjustments: [{ reason: 'Rush preparation' }] }],
    );
    await page.getByRole('link', { name: 'Invoice list' }).click();
    await page.getByRole('heading', { name: 'All invoices' }).waitFor();
    assert.equal(new URL(page.url()).pathname, '/list');
    assert.deepEqual(errors, []);
    console.log(
      `Chrome ${browser.version()} passed invoice drag and keyboard reordering, nested row identity, UI validation, IME, calendar navigation and formatted dates, file retention and submission.`,
    );
  } finally {
    await browser.close();
  }
} finally {
  await server.close();
}
