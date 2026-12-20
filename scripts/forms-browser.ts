import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { routeControls } from './route-controls';

const server = await createServer({
  root: resolve('apps/invoice'),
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
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${address.port}`);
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
    assert.equal(await page.getByLabel('First quantity').textContent(), 'empty');
    assert.equal(await quantity.evaluate((el) => (el as HTMLInputElement).validity.valid), false);
    await quantity.fill('');
    await save.click();
    await page.waitForFunction(
      () => document.activeElement?.getAttribute('inputmode') === 'decimal',
    );
    await quantity.fill('1.5');
    await page.getByRole('button', { name: 'Add line' }).click();
    await page.getByLabel('Item', { exact: true }).nth(1).fill('Travel');
    await page.getByLabel('Quantity', { exact: true }).nth(1).fill('3');
    await page.getByRole('button', { name: 'Remove line' }).first().click();
    assert.equal(await page.getByLabel('Item', { exact: true }).inputValue(), 'Travel');
    assert.equal(
      await page.getByLabel('Item', { exact: true }).evaluate((e) => e === document.activeElement),
      true,
    );
    await page.getByLabel('Paid', { exact: true }).focus();
    await page.keyboard.press('Space');
    await page.getByLabel('Post', { exact: true }).check();
    await page.getByLabel('Currency').selectOption('USD');
    await page.getByLabel('Tags').selectOption(['Priority', 'Client']);
    assert.equal(
      (await page.getByLabel('Payment').textContent())?.replace(/\s+/g, ' ').trim(),
      'paid post USD Priority,Client',
    );
    await page.getByLabel('Due date').fill('2026-12-20');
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
    await page.getByText('Saved 田中 with 1 lines').waitFor();
    await page.getByRole('link', { name: 'Invoice list' }).click();
    await page.getByRole('heading', { name: 'All invoices' }).waitFor();
    assert.equal(new URL(page.url()).pathname, '/list');
    assert.deepEqual(errors, []);
    console.log(
      `Chrome ${browser.version()} passed accessible invoice validation, IME composition, nullable decimal edits, keyed removal focus, keyboard selection, file retention and submission.`,
    );
  } finally {
    await browser.close();
  }
} finally {
  await server.close();
}
