// Drives the console in a real browser against the real server: from an empty folder to a rollout
// that a sample application follows. Run with `bun run --cwd apps/gate-console test:browser`,
// after building the packages. GATE_SCREENSHOTS names a folder for pictures of every page.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type BrowserContext, chromium, type Locator, type Page } from 'playwright-core';
import { createServer } from 'vite';

const repository = join(import.meta.dir, '../..');
const command = (cwd: string, ...args: string[]) => {
  const env = { ...process.env, JOINBUD_GATE_CONSOLE: 'required' };
  const { exitCode } = Bun.spawnSync(args, { cwd, env, stdout: 'inherit', stderr: 'inherit' });
  assert.equal(exitCode, 0, args.join(' '));
};
command(import.meta.dir, 'bun', 'run', 'build');
command(repository, 'cargo', 'build', '-p', 'joinbud-gate-server');

const folder = await mkdtemp(join(tmpdir(), 'joinbud-gate-'));
const server = Bun.spawn(
  [
    join(process.env.CARGO_TARGET_DIR ?? join(repository, 'target'), 'debug/joinbud-gate-server'),
    ...['serve', '--data', join(folder, 'gate.db'), '--listen', '127.0.0.1:0'],
  ],
  { stdout: 'pipe', stderr: 'inherit' },
);
const sample = await createServer({
  root: join(import.meta.dir, 'sample'),
  configFile: false,
  server: { host: '127.0.0.1', port: 0 },
  logLevel: 'warn',
});
const browser = await chromium.launch({
  channel: process.env.CHROME_PATH ? undefined : 'chrome',
  executablePath: process.env.CHROME_PATH,
});

/** The address with the code that the server printed. */
async function setupLink(): Promise<string> {
  let text = '';
  for await (const chunk of server.stdout) {
    text += Buffer.from(chunk).toString();
    const link = /^http\S+\/setup#code=\S+$/m.exec(text);
    if (link && text.endsWith('\n')) return link[0];
  }
  throw new Error(`no link: ${text}`);
}

const problems: string[] = [];
let pictures = 0;
/** Look at a page in both sizes and both colour schemes. */
async function look(page: Page, name: string) {
  const { innerWidth: width, innerHeight: height } = await page.evaluate(() => ({
    innerWidth,
    innerHeight,
  }));
  pictures++;
  // A menu that is still closing would count as too wide.
  const closing = page.locator('[role=presentation][data-closed]').filter({ visible: true });
  await closing.first().waitFor({ state: 'detached' });
  for (const [size, scheme] of [
    [{ width: 1280, height: 900 }, 'light'],
    [{ width: 820, height: 1000 }, 'dark'],
    [{ width: 375, height: 812 }, 'dark'],
  ] as const) {
    await page.setViewportSize(size);
    // Without motion, so that no picture shows a colour halfway.
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    const wide = await page.evaluate(() => {
      const limit = document.documentElement.clientWidth;
      return document.documentElement.scrollWidth <= limit
        ? []
        : [...document.querySelectorAll('body *')]
            .filter((element) => element.getBoundingClientRect().right > limit + 1)
            .map((element) => element.outerHTML.slice(0, 120));
    });
    assert.deepEqual(wide, [], `${name} fits ${size.width} pixels`);
    const unnamed = await page.evaluate(() =>
      [
        ...document.querySelectorAll(
          'input:not([aria-hidden], [type=hidden]), textarea, [role=combobox]',
        ),
      ]
        .filter((input) => !(input as HTMLInputElement).labels?.length)
        .map((input) => input.outerHTML),
    );
    assert.deepEqual(unnamed, [], `${name} names its inputs`);
    if (process.env.GATE_SCREENSHOTS) {
      const file = `${String(pictures).padStart(2, '0')}-${name}-${size.width}.png`;
      // Chrome repeats the top of tall pages when it takes them in one picture of a small window.
      const height = await page.evaluate(() => document.documentElement.scrollHeight);
      await page.setViewportSize({ width: size.width, height: Math.max(height, size.height) });
      await page.screenshot({ path: join(process.env.GATE_SCREENSHOTS, file) });
    }
  }
  await page.setViewportSize({ width, height });
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: null });
}

/** A picture in the size it has. Another size could close what is open. */
async function snap(page: Page, name: string) {
  if (!process.env.GATE_SCREENSHOTS) return;
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(process.env.GATE_SCREENSHOTS, `${name}.png`) });
}

async function open(context: BrowserContext, address: string) {
  const page = await context.newPage();
  page.setDefaultTimeout(5_000);
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => {
    // Chrome reports every refused request, and refusals are part of this story.
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource'))
      problems.push(message.text());
  });
  await page.goto(address);
  return page;
}
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const link = (page: Page, name: string) => page.getByRole('link', { name, exact: true });
const main = (page: Page) => page.getByRole('main');
/** Choose an option of a select by what they show. */
async function choose(
  page: Page,
  label: string,
  option: string | RegExp,
  within: Page | Locator = page,
) {
  await within.getByLabel(label, { exact: true }).click();
  await page.getByRole('option', { name: option, exact: true }).click();
  await page.getByRole('listbox').waitFor({ state: 'detached' });
}
const title = (page: Page, name: string) =>
  page.getByRole('heading', { name, level: 1, exact: true }).waitFor();
/** Press a button that asks for a reason, give one, and wait until that is done. */
async function decide(page: Page, name: string, reason?: string) {
  await button(main(page) as unknown as Page, name)
    .first()
    .click();
  const dialog = page.getByRole('dialog');
  if (reason) await dialog.getByRole('textbox', { name: /^(Reason|Note)/ }).fill(reason);
  if (name === 'Publish') await look(page, 'dialog');
  await dialog.getByRole('button', { name, exact: true }).click();
  await dialog.waitFor({ state: 'detached' });
}
const sidebar = (page: Page) => page.getByRole('navigation', { name: 'Main' });
/** Open the panel of a button, whose name is also its title. */
async function panel(page: Page, name: string) {
  await button(page, name).click();
  const dialog = page.getByRole('dialog', { name, exact: true });
  await dialog.waitFor();
  return dialog;
}
const scopePage = async (page: Page, environment: string, name = 'Features') => {
  await link(page, 'JoinBud Gate').click();
  await page
    .getByRole('list', { name: 'Environments of shop' })
    .getByRole('link', { name: environment, exact: true })
    .click();
  await title(page, `Features in ${environment}`);
  if (name !== 'Features') await sidebar(page).getByRole('link', { name }).click();
};

try {
  await sample.listen();
  const address = sample.httpServer?.address();
  assert(address && typeof address === 'object');
  const setup = await setupLink();
  const origin = new URL(setup).origin;

  // The first administrator.
  const password = crypto.randomUUID();
  const first = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const ann = await open(first, origin);
  await title(ann, 'Set up JoinBud Gate');
  await ann.goto(setup);
  await title(ann, 'Create the first administrator');
  assert(!ann.url().includes('code='), 'the code leaves the address');
  await look(ann, 'setup');
  await ann.getByLabel('Name', { exact: true }).fill('ann');
  await ann.getByLabel('Password', { exact: true }).fill('short');
  await ann.getByLabel('Password again').fill('short');
  await button(ann, 'Create administrator').click();
  await ann.getByText('Use at least 12 characters.').waitFor();
  await ann.getByLabel('Password', { exact: true }).fill(password);
  await ann.getByLabel('Password again').fill(password);
  await button(ann, 'Create administrator').click();
  await title(ann, 'Projects');
  const cookies = await first.cookies();
  assert(cookies.every(({ httpOnly, sameSite }) => httpOnly && sameSite === 'Strict'));

  // A project with a feature.
  await look(ann, 'projects');
  await panel(ann, 'New project');
  await ann.getByLabel('Name', { exact: true }).fill('forgotten');
  await ann.keyboard.press('Escape');
  await ann.getByRole('dialog').waitFor({ state: 'detached' });
  assert.equal(
    await ann.evaluate(() => document.activeElement?.textContent),
    'New project',
    'the focus returns to the button of the panel',
  );
  await panel(ann, 'New project');
  assert.equal(await ann.getByLabel('Name', { exact: true }).inputValue(), '', 'it starts anew');
  await ann.getByLabel('Name', { exact: true }).fill('shop');
  await button(ann, 'Create project').click();
  await title(ann, 'shop');
  await ann.getByText('No use was counted in this period.').waitFor();
  await link(ann, 'Environments').click();
  await title(ann, 'Environments');
  await main(ann).getByRole('link', { name: 'production' }).waitFor();
  await look(ann, 'environments');
  await link(ann, 'Tenants').click();
  await main(ann).getByText('No tenants').waitFor();
  const tenant = await panel(ann, 'Add tenant');
  await tenant.getByRole('textbox', { name: 'Tenant' }).fill('acme');
  await tenant.getByRole('button', { name: 'Add tenant' }).click();
  await tenant.waitFor({ state: 'detached' });
  await main(ann).getByRole('link', { name: 'acme' }).waitFor();
  await link(ann, 'Targeting').click();
  await title(ann, 'Targeting');
  const attribute = await panel(ann, 'Add attribute');
  await attribute.getByLabel('Name', { exact: true }).fill('plan');
  await attribute.getByRole('button', { name: 'Add attribute' }).click();
  await attribute.waitFor({ state: 'detached' });
  await button(ann, 'Remove plan').waitFor();
  const fonts = await ann.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts].map(({ family, status }) => `${family}: ${status}`);
  });
  assert.deepEqual(fonts.sort(), ['Geist Mono: loaded', 'Geist: loaded']);
  await link(ann, 'Features').click();
  await title(ann, 'Features');
  await panel(ann, 'New feature');
  await ann.getByRole('radio', { name: 'Variants' }).check();
  await ann.getByRole('combobox', { name: 'Variants', exact: true }).waitFor();
  await ann.getByRole('radio', { name: 'On or off' }).check();
  await ann.getByLabel('Key').fill('Checkout');
  await button(ann, 'Create feature').click();
  await ann.getByText('Start with a small letter.').waitFor();
  await ann.getByLabel('Key').fill('checkout.express');
  await ann.getByLabel('Description').fill('One page instead of three');
  await ann.getByLabel('Owner').fill('payments');
  await choose(ann, 'Tenants', 'may deny it to their users');
  await look(ann, 'new-feature');
  await button(ann, 'Create feature').click();
  await link(ann, 'checkout.express').waitFor();
  await look(ann, 'project-features');

  // A key, and the sample application with it.
  await link(ann, 'API keys').click();
  await panel(ann, 'New key');
  await ann.getByLabel('Name', { exact: true }).fill('sample');
  await choose(ann, 'Environment', 'production');
  await button(ann, 'Create key').click();
  const key = await ann.getByLabel('Key. It is shown only now').inputValue();
  const url = await ann.getByLabel('Address of the configuration').inputValue();
  await look(ann, 'keys');
  const shop = await open(
    await browser.newContext(),
    `http://127.0.0.1:${address.port}/?${new URLSearchParams({ url, key })}`,
  );
  const follows = (text: string) => shop.getByText(text).waitFor();
  await follows('Revision none: 0 of 50 customers');

  // A second person, who joins with a link.
  await link(ann, 'People').click();
  await panel(ann, 'Add somebody');
  await ann.getByRole('checkbox', { name: 'Administrator' }).waitFor();
  await look(ann, 'new-person');
  await ann.getByLabel('Name', { exact: true }).fill('ben');
  await button(ann, 'Add').click();
  const invitation = await ann.getByLabel(/^Link for ben/).inputValue();
  await ann.getByText('Manage ben').click();
  const benItem = ann.getByRole('listitem').filter({ hasText: 'Manage ben' });
  await choose(ann, 'Role', /^Reviewer/, benItem);
  await benItem.getByRole('button', { name: 'Give role' }).click();
  await benItem.getByText('Reviewer in shop, all environments').waitFor();
  await look(ann, 'people');
  const mark = (name: string) =>
    sidebar(ann)
      .getByRole('link', { name })
      .evaluate((element) => getComputedStyle(element).backgroundColor);
  assert.notEqual(await mark('People'), await mark('Journal'), 'the current page stands out');
  await ann.setViewportSize({ width: 375, height: 812 });
  await button(ann, 'Menu').click();
  await snap(ann, 'menu');
  await ann.getByRole('dialog').getByRole('link', { name: 'Journal' }).click();
  await title(ann, 'Journal of the server');
  await ann.getByRole('dialog').waitFor({ state: 'detached' });
  await ann.setViewportSize({ width: 1280, height: 900 });
  const second = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const ben = await open(second, invitation);
  await title(ben, 'Choose a password');
  await ben.getByLabel('Password', { exact: true }).fill(password);
  await ben.getByLabel('Password again').fill(password);
  await button(ben, 'Save password').click();
  await title(ben, 'Projects');
  assert.equal(await link(ben, 'People').count(), 0, 'only administrators manage people');

  // A rollout to 40% in production, which its author cannot approve.
  await scopePage(ann, 'production');
  await look(ann, 'features');
  await link(ann, 'checkout.express').click();
  await title(ann, 'checkout.express');
  await button(ann, 'Add rule').click();
  await ann.getByLabel('Percent', { exact: true }).fill('140');
  await button(ann, 'Save as a change request').click();
  await ann.getByText('Enter a percentage from 0 to 100.', { exact: true }).waitFor();
  await ann.getByLabel('Percent', { exact: true }).fill('40');
  await look(ann, 'feature');
  await button(ann, 'Save as a change request').click();
  await ann.getByText('40% of users: on').waitFor();
  await ann.getByText('so somebody else has to approve it').waitFor();
  for (const name of ['Approve', 'Publish'])
    assert.equal(await button(ann, name).count(), 0, `${name} is not offered`);
  await ann.getByLabel('User').fill('customer-1');
  await button(ann, 'Simulate').click();
  await ann
    .getByRole('status')
    .filter({ hasText: /changes for them/ })
    .waitFor();
  await look(ann, 'draft');

  // The review. The author changes the draft meanwhile, which the approval must not cover.
  await scopePage(ben, 'production', 'Change requests');
  await look(ben, 'drafts');
  await ben.getByRole('link', { name: /^Change request / }).click();
  await ben.getByText('40% of users: on').waitFor();
  await link(ann, 'Edit checkout.express').click();
  await ann.getByRole('button', { name: /^Rule 1 .*40% of users: on$/ }).click();
  await ann.getByLabel('Percent', { exact: true }).fill('50');
  await button(ann, 'Save in the change request').click();
  await ann.getByText('50% of users: on').waitFor();
  await button(ben, 'Approve').click();
  await ben.getByRole('dialog').getByRole('button', { name: 'Approve' }).click();
  await ben.getByRole('alert').filter({ hasText: 'something changed in the meantime' }).waitFor();
  await ben.keyboard.press('Escape');
  await ben.getByText('50% of users: on').waitFor();
  await decide(ben, 'Approve', 'Looks good');
  await ben.getByText('ben approved on').waitFor();
  assert.equal(await button(ben, 'Publish').count(), 0, 'reviewers do not publish');
  await ann.reload();
  await decide(ann, 'Publish', 'Start the rollout');
  await title(ann, 'History of production');
  await follows('Revision 1:');
  const half = Number(
    /: (\d+) of 50/.exec((await shop.getByRole('status').textContent()) ?? '')?.[1],
  );
  assert(half > 10 && half < 40, `about half of the customers have it: ${half}`);
  await ann
    .getByText('1 of 1 have revision 1')
    .waitFor({ timeout: 1 })
    .catch(async () => {
      await button(ann, 'Refresh').click();
      await ann.getByText('1 of 1 have revision 1').waitFor();
    });

  // The kill switch, with the keyboard only.
  await scopePage(ann, 'production');
  await link(ann, 'checkout.express').click();
  await button(ann, 'Switch off now').focus();
  await ann.keyboard.press('Enter');
  await ann.getByRole('dialog').waitFor();
  await ann.keyboard.press('Escape');
  await ann.getByRole('dialog').waitFor({ state: 'detached' });
  assert.equal(
    await ann.evaluate(() => document.activeElement?.textContent),
    'Switch off now',
    'the focus returns',
  );
  await ann.keyboard.press('Enter');
  for (let i = 0; i < 20; i++) {
    if (await ann.evaluate(() => document.activeElement?.getAttribute('name') === 'reason')) break;
    await ann.keyboard.press('Tab');
  }
  await ann.keyboard.type('Payments fail');
  await ann.keyboard.press('Enter');
  await ann.getByText('Switched off. Publishing').waitFor();
  await follows('Revision 2: 0 of 50 customers');
  await look(ann, 'switched-off');

  // Publishing and rolling back leave the kill switch alone.
  await scopePage(ann, 'production', 'History');
  await decide(ann, 'Roll back to 1', 'Try the old rules');
  await follows('Revision 3: 0 of 50 customers');
  await look(ann, 'history');
  await scopePage(ann, 'production');
  await link(ann, 'checkout.express').click();
  await decide(ann, 'Lift the kill switch', 'Payments work');
  await follows(`Revision 4: ${half} of 50 customers`);

  // A tenant denies the feature to its own users.
  await choose(ann, 'Tenant', 'acme');
  await title(ann, 'Features in acme');
  await link(ann, 'checkout.express').click();
  await choose(ann, 'Who gets what', 'Nobody in this tenant has it');
  await button(ann, 'Save as a change request').click();
  await ann.getByText('Denied to this tenant').waitFor();
  await look(ann, 'tenant-draft');

  // Definitions from code, and two drafts at the same time, where nobody has to approve.
  await sidebar(ann).getByRole('link', { name: 'Back to acme' }).click();
  await title(ann, 'acme');
  await main(ann).getByText('The rules of the project apply, 1 open change request').waitFor();
  await look(ann, 'tenant');
  await main(ann).getByRole('link', { name: 'production' }).click();
  await title(ann, 'Features in acme');
  await sidebar(ann).getByRole('link', { name: 'Back to acme' }).click();
  await sidebar(ann).getByRole('link', { name: 'Settings' }).click();
  await title(ann, 'Settings');
  const definitions = JSON.parse(
    await ann.getByRole('textbox', { name: 'Definitions', exact: true }).inputValue(),
  );
  definitions.features['search.new'] = { kind: 'boolean', default: false, safeDefault: false };
  definitions.attributes.country = 'string';
  await ann.getByLabel('Definitions as JSON').fill(JSON.stringify(definitions));
  await button(ann, 'Compare').click();
  await ann.getByRole('heading', { name: 'search.new is new' }).waitFor();
  await ann.getByRole('heading', { name: 'Attribute country is new' }).waitFor();
  await look(ann, 'import');
  await button(ann, 'Replace features and attributes').click();
  await ann.getByRole('heading', { name: 'search.new is new' }).waitFor({ state: 'detached' });
  const file = ann.waitForEvent('download');
  await button(ann, 'Download').click();
  assert.deepEqual(
    JSON.parse(await readFile(await (await file).path(), 'utf8')),
    definitions,
    'the file has what was imported',
  );
  // An owner, and everybody with an account may look.
  await choose(ann, 'Owner', 'ben');
  await choose(ann, 'Who can see it', 'Everybody who can sign in, to read');
  await button(ann, 'Save settings').click();
  await ann.getByText('Saved.').waitFor();
  await look(ann, 'settings');
  await sidebar(ann).getByRole('link', { name: 'Features' }).click();
  await link(ann, 'search.new').waitFor();
  // Ben is a reviewer, who reads the features and cannot change them.
  await ben.goto(ann.url());
  await link(ben, 'search.new').click();
  await ben.getByText('You can read this.').waitFor();
  assert(await button(ben, 'Save feature').isDisabled(), 'readers do not save');
  await sidebar(ben).getByRole('link', { name: 'Settings' }).click();
  await ben.getByText('Everybody who can sign in, to read').waitFor();
  assert.equal(await button(ben, 'Save settings').count(), 0);
  const drafts: string[] = [];
  for (const feature of ['checkout.express', 'search.new']) {
    await scopePage(ann, 'development');
    await link(ann, feature).click();
    await choose(ann, 'Who gets what', 'Everyone gets the same value');
    await button(ann, 'Save as a change request').click();
    await ann.getByText('Everyone gets on').waitFor();
    drafts.push(ann.url());
  }
  await ann.goto(drafts[0] ?? '');
  await decide(ann, 'Publish', 'Try it');
  await title(ann, 'History of development');
  await ann.goto(drafts[1] ?? '');
  await button(ann, 'Bring up to date').click();
  await ann.getByText('0 of 0 needed approvals.').waitFor();
  assert.equal(await link(ann, 'checkout.express').count(), 0, 'the other draft is kept');
  // Now, in the time zone of the page. The server looks for due publications every few seconds.
  await button(ann, 'Publish later').click();
  const now = new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString();
  // The calendar with the keyboard: today has the focus, and the hour can be typed.
  await button(ann, 'When').press('Enter');
  await ann.getByRole('gridcell', { selected: false }).first().waitFor();
  await ann.waitForFunction(() => document.activeElement?.ariaLabel?.startsWith('Today'));
  await ann.keyboard.press('Enter');
  await ann.getByLabel('Time', { exact: true }).fill(now.slice(11, 16));
  await snap(ann, 'calendar');
  await button(ann, 'Done').click();
  await ann.getByRole('button', { name: /^When: / }).waitFor();
  await ann.getByLabel('Reason').fill('Overnight');
  await ann.getByRole('dialog').getByRole('button', { name: 'Publish later' }).click();
  // It is due at once, so the server can be faster than this page.
  await ann.getByText(/ann planned it for|It was published\./).waitFor();
  await look(ann, 'planned');
  for (let i = 0; (await ann.getByText('It was published.').count()) === 0; i++) {
    assert(i < 30, 'the plan is carried out');
    await ann.waitForTimeout(500);
    await ann.reload();
    await ann.getByText('By ann.').waitFor();
  }
  await scopePage(ann, 'development');
  // The console shows what others changed, here the server, after a reload.
  await ann.reload();
  await main(ann).getByText('Everyone: on').nth(1).waitFor();

  // Another origin counts uses with its key, and the overview shows them.
  const use = (uses: number) =>
    shop.evaluate(
      async ([config, key, uses]) => {
        const { status } = await fetch(String(config).replace('client-config', 'usage'), {
          method: 'POST',
          headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
          body: JSON.stringify({ uses: { 'checkout.express': uses } }),
        });
        if (status !== 204) throw new Error(`usage: ${status}`);
      },
      [url, key, uses],
    );
  await use(1234);
  await sidebar(ann).getByRole('link', { name: 'Back to environments' }).click();
  await title(ann, 'Environments');
  await sidebar(ann).getByRole('link', { name: 'Overview' }).click();
  await ann.getByRole('heading', { name: '1,234 uses' }).waitFor();
  await main(ann).getByText('1,234 by clients').waitFor();
  await ann.getByText('Not used: search.new').waitFor();
  const day = ann.getByRole('slider', { name: 'Uses by day' });
  assert.match((await day.getAttribute('aria-valuetext')) ?? '', /: 1,234 uses$/);
  await day.press('ArrowLeft');
  assert.match((await day.getAttribute('aria-valuetext')) ?? '', /: 0 uses$/);
  await ann
    .getByRole('list', { name: 'Rollout by environment' })
    .getByText('On for everyone 2')
    .waitFor();
  await look(ann, 'overview');
  await choose(ann, 'Environment', 'development', main(ann));
  await ann.getByText('No use was counted in this period.').waitFor();
  await scopePage(ann, 'development');

  // The page of the attributes names the published rules that use them.
  await link(ann, 'search.new').click();
  await choose(ann, 'Who gets what', /^Rules decide/);
  await button(ann, 'Add rule').click();
  await button(ann, 'Add condition').first().click();
  await choose(ann, 'Attribute', 'plan');
  await ann
    .getByRole('group', { name: /^Who is meant/ })
    .getByLabel('Value', { exact: true })
    .fill('pro');
  await ann.getByLabel('Percent', { exact: true }).fill('100');
  await look(ann, 'condition');
  await button(ann, 'Save as a change request').click();
  await decide(ann, 'Publish', 'Only for pro');
  await title(ann, 'History of development');
  await sidebar(ann).getByRole('link', { name: 'Back to environments' }).click();
  await sidebar(ann).getByRole('link', { name: 'Targeting' }).click();
  await ann.getByRole('list', { name: 'Rules that use plan' }).waitFor();
  await look(ann, 'attributes');
  await link(ann, 'search.new in development').click();
  await title(ann, 'search.new');

  // A feature in Labs that needs a capability and another feature, and excludes a third one.
  await sidebar(ann).getByRole('link', { name: 'Back to environments' }).click();
  await sidebar(ann).getByRole('link', { name: 'Features' }).click();
  await link(ann, 'search.new').click();
  await ann.getByLabel('Exclusion group').fill('helpers');
  await button(ann, 'Save feature').click();
  await title(ann, 'Features');
  const form = await panel(ann, 'New feature');
  await form.getByLabel('Key').fill('assistant');
  await choose(ann, 'Who decides it', 'Only the server decides', form);
  await form.getByText('The result for this user, without the rules.').waitFor();
  await form.getByRole('checkbox', { name: /^Offer it in Labs/ }).check();
  await button(ann, 'Create feature').click();
  await form.getByText('Fill this in.').waitFor();
  await form.getByLabel('Name for users').fill('Assistant');
  await form.getByLabel('Explanation for users').fill('Answers questions about an order');
  await form.getByRole('button', { name: 'Add feature' }).click();
  await choose(ann, 'Feature 1', 'checkout.express', form);
  await form.getByLabel('Exclusion group').fill('helpers');
  await form.getByText('Also in it: search.new (1)').waitFor();
  await form.getByLabel('Needed for the feature').fill('webgpu');
  await ann.keyboard.press('Enter');
  await form.getByRole('button', { name: 'Remove webgpu' }).waitFor();
  await ann.keyboard.press('Tab');
  await look(ann, 'new-lab');
  await button(ann, 'Create feature').click();
  // The server refuses two features of a group with the same priority.
  await form.getByText(/priority collides with another one/).waitFor();
  await form.getByLabel('Priority').fill('2');
  await button(ann, 'Create feature').click();
  await form.waitFor({ state: 'detached' });

  await sidebar(ann).getByRole('link', { name: 'Labs' }).click();
  await title(ann, 'Labs');
  await main(ann).getByRole('link', { name: 'Assistant' }).waitFor();
  await choose(ann, 'Environment', 'development', main(ann));
  await choose(ann, 'Their choice for assistant', 'on');
  await button(ann, 'Show their list').click();
  const offered = ann.getByRole('list', { name: 'Their list' });
  await offered.getByText('They get off: they lack a capability. They chose on.').waitFor();
  // A capability that is known is offered while somebody types. A comma adds one that is not.
  const able = ann.getByRole('combobox', { name: 'Capabilities' });
  await able.pressSequentially('web');
  await ann.getByRole('option', { name: 'webgpu' }).waitFor();
  await snap(ann, 'suggestions');
  await ann.keyboard.press('ArrowDown');
  await ann.keyboard.press('Enter');
  await able.pressSequentially('hdr,touch');
  await ann.keyboard.press('Escape');
  await ann.keyboard.press('Escape');
  await ann.keyboard.press('Enter');
  for (const name of ['webgpu', 'hdr', 'touch']) await button(ann, `Remove ${name}`).waitFor();
  await snap(ann, 'tags');
  await button(ann, 'Remove hdr').click();
  await able.press('Backspace');
  await button(ann, 'Remove touch').waitFor({ state: 'detached' });
  await button(ann, 'Show their list').click();
  await offered.getByText('They get on: their own choice. They chose on.').waitFor();
  await look(ann, 'labs');

  await sidebar(ann).getByRole('link', { name: 'Relations' }).click();
  await title(ann, 'Relations');
  const members = ann.getByRole('list', { name: 'Exclusion group helpers' });
  await members.waitFor();
  assert.deepEqual(await members.getByRole('link').allTextContents(), ['assistant', 'search.new']);
  await look(ann, 'relations');

  await sidebar(ann).getByRole('link', { name: 'Targeting' }).click();
  const tabs = ann.getByRole('navigation', { name: 'Targeting' });
  await tabs.getByRole('link', { name: 'Capabilities' }).click();
  await ann.getByRole('list', { name: 'Capabilities' }).getByText('webgpu').waitFor();
  await look(ann, 'capabilities');
  await tabs.getByRole('link', { name: 'Rules' }).click();
  await choose(ann, 'Depends on', 'Uses plan');
  await link(ann, 'checkout.express in development').waitFor({ state: 'detached' });
  assert.equal(
    await ann
      .getByRole('list', { name: 'Rules' })
      .getByRole('listitem')
      .filter({ has: ann.getByRole('link') })
      .count(),
    1,
  );
  await link(ann, 'search.new in development').waitFor();
  await look(ann, 'rules');

  // Uses come from clients here. A feature that is switched off gets no new ones.
  await sidebar(ann).getByRole('link', { name: 'Visibility' }).click();
  await title(ann, 'Visibility');
  await ann.getByRole('cell', { name: '1,234 by clients' }).waitFor();
  await choose(ann, 'Environment', 'production', main(ann));
  await ann
    .getByText('No rules. All of them stay on the server.')
    .or(ann.getByText('The rules of checkout.express.'))
    .waitFor();
  const counts = ann.getByRole('switch', { name: 'Count uses of checkout.express' });
  await counts.click();
  await ann
    .getByRole('switch', { name: 'Count uses of checkout.express', checked: false })
    .waitFor();
  await use(1);
  await ann.reload();
  await ann.getByRole('cell', { name: '1,234 by clients' }).waitFor();
  await look(ann, 'visibility');
  await counts.click();
  await ben.goto(ann.url());
  await title(ben, 'Visibility');
  await ben.getByRole('switch', { name: 'Count uses of search.new' }).waitFor();
  assert(await ben.getByRole('switch', { name: 'Count uses of search.new' }).isDisabled());

  // Try somebody, read why, and save what they should get.
  await sidebar(ann).getByRole('link', { name: 'Test' }).click();
  await title(ann, 'Test');
  await choose(ann, 'Environment', 'development', main(ann));
  await ann.waitForURL(/environment=development/);
  await ann.getByLabel('User', { exact: true }).fill('customer-1');
  // The value of a published rule is offered.
  await ann.getByRole('combobox', { name: 'plan', exact: true }).click();
  await ann.getByRole('option', { name: 'pro', exact: true }).click();
  await button(ann, 'Try').click();
  const got = ann.getByRole('list', { name: 'What they get' }).getByRole('listitem');
  const search = got.filter({ has: link(ann, 'search.new') });
  await search.getByText('(in the share of a rule)').waitFor();
  await button(ann, 'Why search.new').click();
  await search.getByText('Rule “rule-1”: applies').waitFor();
  await look(ann, 'test');
  await button(ann, 'Save as a test').click();
  const saving = ann.getByRole('dialog');
  await saving.getByLabel('Name of the test').fill('Pro gets the search');
  await saving.getByRole('button', { name: 'Save as a test' }).click();
  await saving.getByText('Choose what at least one feature should be.').waitFor();
  await choose(ann, 'search.new', /^Should be on/, saving);
  await snap(ann, 'save-test');
  await saving.getByRole('button', { name: 'Save as a test' }).click();
  await saving.waitFor({ state: 'detached' });
  await ann.getByText('1 of 1 pass with what is published.').waitFor();
  const testing = ann.url();

  // A draft that breaks the test. Reviewers see it, and the server agrees with the page.
  await scopePage(ann, 'development');
  await link(ann, 'search.new').click();
  await ann.getByRole('button', { name: /^Rule 1 / }).click();
  await ann
    .getByRole('group', { name: /^Who is meant/ })
    .getByLabel('Value', { exact: true })
    .fill('team');
  await button(ann, 'Save as a change request').click();
  await ann.getByText('1 of 1 fail with this change.').waitFor();
  await ann.getByText('search.new is off, and should be on').waitFor();
  await ann.getByLabel('User', { exact: true }).fill('customer-1');
  await ann.getByLabel('plan', { exact: true }).fill('pro');
  await button(ann, 'Simulate').click();
  const simulated = ann.getByRole('table', { name: 'What changes for them' });
  await simulated.waitFor();
  assert.deepEqual(await simulated.getByRole('row').nth(1).getByRole('cell').allTextContents(), [
    'on (in the share of a rule)',
    'off (no rule matches, so the default applies)',
  ]);
  await look(ann, 'failing-test');
  const broken = ann.url();
  await ann.goto(testing);
  await choose(ann, 'Compare with', /^Change request /);
  await button(ann, 'Try Pro gets the search').click();
  await search.getByText('Different').waitFor();
  assert.match(
    (await search.textContent()) ?? '',
    /on \(in the share of a rule\).*off \(no rule matches, so the default applies\)/,
  );
  await look(ann, 'compare');
  // Ben may look at the tests and try somebody, and saves nothing.
  await ben.goto(testing.replace('development', 'production'));
  await button(ben, 'Try').click();
  await ben.getByRole('list', { name: 'What they get' }).waitFor();
  assert.equal(await button(ben, 'Save as a test').count(), 0);
  // The test stops nobody.
  await ann.goto(broken);
  await decide(ann, 'Publish', 'Only for teams');
  await title(ann, 'History of development');
  await ann.goto(testing);
  await ann.getByText('1 of 1 fail with what is published.').waitFor();
  await scopePage(ann, 'development');

  // Where nobody has to approve, a change is planned as it is saved.
  await link(ann, 'search.new').click();
  await ann.getByLabel('Title (optional)').fill('Search for everybody');
  await ann.getByLabel('Description (optional)').fill('Support is ready');
  await choose(ann, 'Who gets what', 'Everyone gets the same value');
  await button(ann, 'Publish it by itself (optional)').press('Enter');
  await ann.waitForFunction(() => document.activeElement?.ariaLabel?.startsWith('Today'));
  await ann.keyboard.press('ArrowDown');
  await ann.waitForFunction(() => /\d{4}$/.test(document.activeElement?.ariaLabel ?? ''));
  await ann.waitForFunction(() => !document.activeElement?.ariaLabel?.startsWith('Today'));
  await ann.keyboard.press('Enter');
  await button(ann, 'Done').click();
  await ann.getByRole('button', { name: /^Publish it by itself .*: / }).waitFor();
  await look(ann, 'plan');
  await button(ann, 'Save and plan').click();
  await title(ann, 'Search for everybody');
  await ann.getByText('Support is ready').waitFor();
  await ann.getByText('ann planned it for').waitFor();
  await sidebar(ann).getByRole('link', { name: 'Scheduled 1 waiting' }).click();
  await title(ann, 'Scheduled');
  await ann
    .getByRole('list', { name: 'Scheduled' })
    .getByRole('link', { name: 'Search for everybody' })
    .waitFor();
  await look(ann, 'scheduled');
  // Addresses from before still open the same pages.
  await ann.goto(ann.url().replace('scheduled', 'drafts'));
  await title(ann, 'Change requests');
  assert(ann.url().endsWith('/change-requests'));

  // What differs between two environments, and a copy that somebody still has to approve.
  await sidebar(ann).getByRole('link', { name: 'Back to environments' }).click();
  await sidebar(ann).getByRole('link', { name: 'Compare' }).click();
  await title(ann, 'Compare');
  await ann.getByRole('heading', { name: '2 features with other rules' }).waitFor();
  await look(ann, 'compare-environments');
  await button(ann, 'Copy search.new to production').click();
  await title(ann, 'Copy search.new from development');
  await button(ann, 'Edit title').click();
  await ann.getByRole('dialog').getByLabel('Title (optional)').fill('Search in production');
  await ann.getByRole('dialog').getByRole('button', { name: 'Edit title' }).click();
  await title(ann, 'Search in production');
  await decide(ann, 'Close');
  await title(ann, 'Change requests');
  await main(ann).getByRole('link', { name: 'Closed', exact: true }).click();
  await ann.getByRole('table', { name: 'Closed change requests' }).waitFor();
  await look(ann, 'closed');
  await link(ann, 'Search in production').click();
  await ann.getByText('It was closed without being published.').waitFor();
  await main(ann).getByRole('link', { name: 'search.new' }).waitFor();
  await sidebar(ann).getByRole('link', { name: 'Back to environments' }).click();
  await sidebar(ann).getByRole('link', { name: 'Compare' }).click();
  const comparing = main(ann).getByRole('navigation', { name: 'Compare' });
  await comparing.getByRole('link', { name: 'One feature' }).click();
  await choose(ann, 'Feature', 'search.new');
  await ann.getByText('Its rules are not the same everywhere.').waitFor();
  await comparing.locator('[aria-current=page]', { hasText: 'One feature' }).waitFor();
  await look(ann, 'compare-feature');
  await comparing.getByRole('link', { name: 'People' }).click();
  const [one, two] = ['First person', 'Second person'].map((name) =>
    ann.getByRole('form', { name }),
  );
  await one?.getByLabel('User', { exact: true }).fill('customer-1');
  await one?.getByLabel('plan', { exact: true }).fill('team');
  await two?.getByLabel('User', { exact: true }).fill('customer-1');
  await button(ann, 'Compare').click();
  await got
    .filter({ has: link(ann, 'search.new') })
    .getByText('Different')
    .waitFor();
  await look(ann, 'compare-people');

  // A list of people from a file. Its members are not in the review, but can be looked at there.
  await scopePage(ann, 'development', 'Segments');
  await title(ann, 'Segments in development');
  await look(ann, 'segments-empty');
  await panel(ann, 'New segment');
  await ann.getByText('This is the first segment here.').waitFor();
  await ann.getByLabel('Name', { exact: true }).fill('beta testers');
  await choose(ann, 'Who is in it', 'A list of ids');
  await button(ann, 'Save as a change request').click();
  await ann.getByText('Use letters, digits, - and _, without spaces.').waitFor();
  await ann.getByLabel('Name', { exact: true }).fill('beta-testers');
  await ann.getByLabel('Description (optional)').fill('Signed up for early access');
  await button(ann, 'Members now (optional)').click();
  const csv = (name: string, text: string) => ({
    name,
    mimeType: 'text/csv',
    buffer: Buffer.from(text),
  });
  const people = 'email;user\na@example.com;customer-1\nb@example.com;customer-2\n';
  await ann.getByLabel('CSV file').setInputFiles(csv('beta.csv', people));
  await choose(ann, 'Column with the ids', 'user');
  await ann.getByText('2 ids, such as customer-1, customer-2').waitFor();
  await look(ann, 'new-segment');
  await button(ann, 'Save as a change request').click();
  await title(ann, 'Add segment beta-testers');
  await ann.getByText('2 members, before 0. 2 added and 0 removed.').waitFor();
  await button(ann, 'Show the members of beta-testers').click();
  await ann
    .getByRole('list', { name: 'Members of beta-testers' })
    .getByText('customer-2')
    .waitFor();
  await look(ann, 'segment-request');
  await decide(ann, 'Publish', 'Early access starts');
  await title(ann, 'History of development');
  await button(ann, 'Changes').first().click();
  await ann.getByRole('list', { name: 'Segments that change' }).getByText('2 members').waitFor();
  await look(ann, 'segment-history');

  // A segment by rules, which uses the list, and a feature that uses it.
  await sidebar(ann).getByRole('link', { name: 'Segments' }).click();
  await panel(ann, 'New segment');
  await ann.getByLabel('Name', { exact: true }).fill('early');
  await button(ann, 'Add condition').click();
  await choose(ann, 'Attribute', 'in segment');
  await choose(ann, 'Segment', 'beta-testers');
  await button(ann, 'Add condition').click();
  await choose(ann, 'Combine', 'One condition is enough');
  await ann.getByLabel('Attribute', { exact: true }).last().click();
  await ann.getByRole('option', { name: 'plan', exact: true }).click();
  await ann.getByLabel('Value', { exact: true }).fill('team');
  await look(ann, 'new-rule-segment');
  await button(ann, 'Save as a change request').click();
  await title(ann, 'Add segment early');
  await decide(ann, 'Publish', 'One name for both');
  await title(ann, 'History of development');
  await sidebar(ann).getByRole('link', { name: 'Features' }).click();
  // Everybody can read the rules of this one, so it cannot use a list, also not through a segment.
  await link(ann, 'checkout.express').click();
  await button(ann, 'Add rule').click();
  await ann.getByText('Segments with a list of people are not offered').waitFor();
  await sidebar(ann).getByRole('link', { name: 'Features' }).click();
  await link(ann, 'search.new').click();
  await title(ann, 'search.new');
  await button(ann, 'Add rule').click();
  const rule = ann.getByRole('list', { name: 'Rules' }).getByRole('listitem').last();
  await rule.getByLabel('Percent', { exact: true }).fill('100');
  await rule.getByRole('button', { name: 'Add condition' }).click();
  await choose(ann, 'Attribute', 'in segment', rule);
  await choose(ann, 'Segment', 'early', rule);
  await look(ann, 'segment-rule');

  // Rules are cards that close to a sentence, and change places by dragging or with the arrows.
  const rules = ann.getByRole('list', { name: 'Rules' });
  const order = () => rules.locator('h3 .font-medium.text-sm').allTextContents();
  const head = (name: string) =>
    rules.getByRole('button', { name: new RegExp(`^Rule . ${name} `) });
  assert.deepEqual(await order(), ['rule-1', 'rule-2']);
  await head('rule-1').getByText('If plan is “team”: 100% of users: on').waitFor();
  assert.equal(await head('rule-2').getByText('If in segment').isVisible(), false);
  await rule.getByLabel('Percent', { exact: true }).fill('140');
  await rules.getByRole('button', { name: /^Rule 2 rule-2/ }).click();
  await head('rule-2').getByText('Not complete. Enter a percentage from 0 to 100.').waitFor();
  await button(ann, 'Save as a change request').click();
  await rule.getByText('Enter a percentage from 0 to 100.', { exact: true }).last().waitFor();
  await ann.waitForFunction(() => document.activeElement?.getAttribute('aria-invalid') === 'true');
  await rule.getByLabel('Percent', { exact: true }).fill('100');
  await rules.getByRole('button', { name: /^Rule 2 rule-2/ }).click();
  await head('rule-2').getByText('If in segment “early”: 100% of users: on').waitFor();
  await look(ann, 'rules-closed');
  const handle = rules.getByRole('button', { name: 'Move rule 2' });
  const drag = async () => {
    await handle.hover();
    const [from, to] = [await handle.boundingBox(), await head('rule-1').boundingBox()];
    assert.ok(from && to);
    await ann.mouse.down();
    await ann.mouse.move(from.x + from.width / 2, to.y + 4, { steps: 8 });
  };
  await drag();
  await look(ann, 'rules-dragged');
  await ann.keyboard.press('Escape');
  await ann.mouse.up();
  assert.deepEqual(await order(), ['rule-1', 'rule-2'], 'Escape puts it back');
  await drag();
  await ann.mouse.up();
  assert.deepEqual(await order(), ['rule-2', 'rule-1']);
  await rules.getByRole('button', { name: 'Move rule 1' }).press('ArrowDown');
  await ann.getByText('Now at place 2 of 2').waitFor();
  assert.deepEqual(await order(), ['rule-1', 'rule-2']);
  await ann.waitForFunction(
    () => document.activeElement?.getAttribute('aria-label') === 'Move rule 2',
  );
  await button(ann, 'Save as a change request').click();
  await ann.getByText('in segment “early”').first().waitFor();
  await decide(ann, 'Publish', 'For early access');
  await title(ann, 'History of development');

  // Members change at once, and a segment in use stays.
  await sidebar(ann).getByRole('link', { name: 'Segments' }).click();
  await look(ann, 'segments');
  await link(ann, 'beta-testers').click();
  await title(ann, 'beta-testers');
  await ann.getByLabel('Or type ids').fill('customer-3\ncustomer-1');
  await ann.getByText('1 new, 0 removed, 3 members after that.').waitFor();
  await button(ann, 'Change members').click();
  await ann.getByText('Done. 3 members now, 1 added and 0 removed.').waitFor();
  await ann.getByRole('list', { name: 'Members' }).getByText('customer-3').waitFor();
  await button(ann, 'Keep it up to date from another tool').click();
  await look(ann, 'segment');
  await button(ann, 'Remove').click();
  const removing = ann.getByRole('dialog');
  await removing.getByText('Rules still use this segment').waitFor();
  await removing.getByRole('button', { name: 'Remove' }).click();
  await removing.getByText('It is still used.').waitFor();
  await ann.keyboard.press('Escape');
  await sidebar(ann).getByRole('link', { name: 'Audit log' }).click();
  await ann.getByText('3 members, 1 added and 0 removed').waitFor();
  await ann.goto(testing);
  await ann.getByLabel('User', { exact: true }).fill('customer-3');
  await button(ann, 'Try').first().click();
  await got
    .filter({ has: link(ann, 'search.new') })
    .getByText('(in the share of a rule)')
    .waitFor();

  // Somebody leaves the list while a change request for it waits. They do not come back with it.
  const call = (method: string, path: string, body: object, key?: string) =>
    ann.evaluate(
      async ({ method, path, body, key }) => {
        const answer = await fetch(`/api${path}`, {
          method,
          headers: {
            'content-type': 'application/json',
            ...(key ? { authorization: `Bearer ${key}` } : {}),
          },
          body: JSON.stringify(body),
        });
        if (!answer.ok) throw new Error(`${path}: ${answer.status}`);
        return answer.json();
      },
      { method, path, body, key },
    );
  const development = '/projects/shop/environments/development';
  const review = (reviewedMembers: boolean) =>
    call('PUT', `/admin${development}`, { approvals: 0, reviewedMembers });
  await review(true);
  await scopePage(ann, 'development', 'Segments');
  await ann.reload();
  await link(ann, 'beta-testers').click();
  await ann.getByLabel('Or type ids').fill('customer-4');
  await button(ann, 'Save as a change request').first().click();
  await title(ann, 'Change the members of beta-testers');
  await ann.getByText('4 members, before 3. 1 added and 0 removed.').waitFor();
  await review(false);
  const beta = `${development}/segments/beta-testers/members`;
  await call('POST', beta, { remove: ['customer-1'] });
  await ann.reload();
  await button(ann, 'Bring up to date').click();
  await ann.getByText('3 members, before 2. 1 added and 0 removed.').waitFor();
  await decide(ann, 'Close');
  await title(ann, 'Change requests');
  await call('POST', beta, { add: ['customer-1'] });
  await ann.reload();

  // One person, with a value of their own.
  await sidebar(ann).getByRole('link', { name: 'Identities' }).click();
  await title(ann, 'Identities in development');
  await look(ann, 'identities-empty');
  await button(ann, 'Look up').click();
  await ann.getByText('Enter the id of a user or of a visitor.').waitFor();
  await ann.getByLabel('User', { exact: true }).fill('customer-3');
  await button(ann, 'Look up').click();
  const groups = ann.getByRole('list', { name: 'Segments they are in' });
  await groups.getByText('beta-testers').waitFor();
  await groups.getByText('early').waitFor();
  const theirs = got.filter({ has: link(ann, 'search.new') });
  await theirs.getByRole('button', { name: 'Override' }).click();
  await choose(ann, 'Value', 'off');
  await snap(ann, 'override');
  await ann.getByRole('dialog').getByRole('button', { name: 'Override' }).click();
  await title(ann, 'Override search.new');
  await decide(ann, 'Publish', 'They asked for it');
  await title(ann, 'History of development');
  // A kill switch comes first, so another value would do nothing.
  const emergency = `${development}/emergency`;
  await call('POST', emergency, { feature: 'search.new', killed: true, reason: 'Slow' });
  await sidebar(ann).getByRole('link', { name: 'Identities' }).click();
  await ann.reload();
  await button(ann, 'Look up customer-3').click();
  await theirs.getByRole('button', { name: 'Change override' }).click();
  await choose(ann, 'Value', 'on');
  await ann.getByRole('dialog').getByRole('button', { name: 'Change override' }).click();
  await ann.getByText('That would have no effect.').waitFor();
  await ann.keyboard.press('Escape');
  await call('POST', emergency, { feature: 'search.new', killed: false, reason: 'Fast again' });

  // Users that applications send are kept only after somebody switches that on.
  const { key: sender } = await call('POST', '/admin/keys', {
    ...{ name: 'Backend', project: 'shop', environment: 'development', tenant: '' },
    role: 'app-server',
  });
  const visitors = [
    { id: 'customer-7', attributes: { plan: 'team', email: 'c@example.com' } },
    { id: 'customer-8' },
  ];
  const send = () => call('POST', `${development}/identities`, { identities: visitors }, sender);
  assert.deepEqual(await send(), { kept: 0 });
  await button(ann, 'Keep seen users').click();
  const keep = ann.getByRole('dialog');
  await keep.getByLabel('Attributes to keep').fill('plan');
  await ann.keyboard.press('Enter');
  await keep.getByLabel('Days to keep them after they were last seen').click();
  await snap(ann, 'keep-seen');
  await keep.getByRole('button', { name: 'Keep seen users' }).click();
  await ann.getByText('kept for 30 days with plan').waitFor();
  assert.deepEqual(await send(), { kept: 2 });
  await ann.getByLabel('Find an id').fill('Customer-7');
  await button(ann, 'Find').last().click();
  const seen = ann.getByRole('list', { name: 'Seen users' }).getByRole('listitem');
  await seen.getByText('plan “team”').waitFor();
  assert.equal(await seen.count(), 1);
  await seen.getByRole('button', { name: 'Look up customer-7' }).click();
  await ann.getByText('User customer-7, plan “team”').waitFor();
  await look(ann, 'identities');
  await seen.getByRole('button', { name: 'Delete' }).click();
  await ann.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await ann.getByText('Nobody.', { exact: true }).waitFor();
  await sidebar(ann).getByRole('link', { name: 'Audit log' }).click();
  await ann.getByText('1 person').waitFor();

  // An experiment, from the first metric to the result. The kill switch above changed the rules.
  await ann.reload();
  await sidebar(ann).getByRole('link', { name: 'Experiments' }).click();
  await title(ann, 'Experiments in development');
  await ann.getByText('It needs a metric first').waitFor();
  await look(ann, 'experiments-empty');
  await sidebar(ann).getByRole('link', { name: 'Metrics' }).click();
  await title(ann, 'Metrics');
  for (const [name, event, kind, direction] of [
    ['purchases', 'purchase', 'Share of people who did it', 'More is better'],
    ['wait', 'page-loaded', 'Average of its values for a person', 'Less is better'],
  ] as const) {
    const metric = await panel(ann, 'New metric');
    await metric.getByLabel('Name', { exact: true }).fill(name);
    await metric.getByLabel('Event', { exact: true }).fill(event);
    await choose(ann, 'What to compare', kind, metric);
    await choose(ann, 'Direction', direction, metric);
    await metric.getByRole('button', { name: 'Save metric' }).click();
    await metric.waitFor({ state: 'detached' });
    await main(ann).getByText(`from the event “${event}”`).waitFor();
  }
  await look(ann, 'metrics');
  await sidebar(ann).getByRole('link', { name: 'Experiments' }).click();
  const plan = await panel(ann, 'New experiment');
  await choose(ann, 'Feature', 'search.new', plan);
  await plan.getByLabel('Name', { exact: true }).fill('search');
  await plan.getByRole('textbox', { name: 'Hypothesis' }).fill('Who finds more buys more.');
  await plan.getByLabel('Other metrics to watch (optional)').fill('wait');
  await ann.keyboard.press('Enter');
  await plan.getByLabel('Percent of variant 1').fill('40');
  await plan.getByRole('button', { name: 'Save plan' }).click();
  await plan.getByText('The shares have to add up to 100.').waitFor();
  await plan.getByLabel('Percent of variant 1').fill('50');
  await snap(ann, 'new-experiment');
  await plan.getByRole('button', { name: 'Save plan' }).click();
  await title(ann, 'search Planned');
  await look(ann, 'experiment-planned');
  await button(ann, 'Start').click();
  await title(ann, 'Start experiment search');
  await sidebar(ann).getByRole('link', { name: 'Experiments' }).click();
  await link(ann, 'search').click();
  await main(ann).getByRole('link', { name: 'a change request' }).click();
  await decide(ann, 'Publish', 'We want to know');
  await title(ann, 'History of development');
  await sidebar(ann).getByRole('link', { name: 'Experiments' }).click();
  await link(ann, 'search').click();
  await title(ann, 'search Running');
  await ann.getByText('Nobody yet.').waitFor();
  // Invented people: one in five buys with it, and one in ten without.
  const crowd = Array.from({ length: 400 }, (_, i) => {
    const value = i % 2 === 1;
    return { value, who: { subjectId: `visitor-${i}` }, buys: i % 20 < (value ? 4 : 2) };
  });
  await call(
    'POST',
    `${development}/events`,
    {
      batch: 'invented',
      exposures: crowd.map(({ value, who }) => ({
        ...{ feature: 'search.new', ruleId: 'experiment-search' },
        ...{ ...who, value },
      })),
      events: crowd.flatMap(({ who, buys }, i) => [
        { ...who, name: 'page-loaded', value: 200 + (i % 7) },
        ...(buys ? [{ ...who, name: 'purchase' }] : []),
      ]),
    },
    sender,
  );
  await ann.reload();
  await ann.getByRole('list', { name: 'purchases compared with control' }).waitFor();
  await ann.getByText('Better, ').waitFor();
  await ann.getByText('No clear difference, ').waitFor();
  await look(ann, 'experiment');
  await ann.getByText('Only servers', { exact: true }).click();
  await ann.getByText('400 so far. 400 were reported by servers').waitFor();
  await button(ann, 'End').click();
  await choose(ann, 'Afterwards', 'As it was before the experiment', ann.getByRole('dialog'));
  await snap(ann, 'end-experiment');
  await ann.getByRole('dialog').getByRole('button', { name: 'End' }).click();
  await title(ann, 'End experiment search');
  await decide(ann, 'Publish', 'We know enough');
  await title(ann, 'History of development');
  await sidebar(ann).getByRole('link', { name: 'Experiments' }).click();
  await look(ann, 'experiments');
  await link(ann, 'search').click();
  await title(ann, 'search Ended');
  await ann.getByRole('list', { name: 'purchases compared with control' }).waitFor();
  await ann.goto(testing);

  // Another environment lacks them. A copy brings what its rules need.
  await sidebar(ann).getByRole('link', { name: 'Compare' }).click();
  await ann.getByRole('heading', { name: '2 segments that differ' }).waitFor();
  await look(ann, 'compare-segments');
  await button(ann, 'Copy search.new to production').click();
  await title(ann, 'Copy search.new from development');
  const come = ann.getByRole('list', { name: 'Segments that change' });
  await come.getByText('3 members, before 0.').waitFor();
  await come.getByRole('link', { name: 'Segment early' }).waitFor();
  await decide(ann, 'Close');
  await title(ann, 'Change requests');

  // Segments that all environments of a project share.
  await link(ann, 'JoinBud Gate').click();
  await panel(ann, 'New project');
  await ann.getByLabel('Name', { exact: true }).fill('mobile');
  await button(ann, 'Create project').click();
  await title(ann, 'mobile');
  await link(ann, 'Settings').click();
  await choose(ann, 'Where segments belong', 'In the project, so all environments share them');
  await sidebar(ann).getByRole('link', { name: 'Segments' }).waitFor();
  await ann
    .getByRole('list', { name: 'Reviews' })
    .getByText('shared segments', { exact: true })
    .waitFor();
  await look(ann, 'segment-settings');
  await sidebar(ann).getByRole('link', { name: 'Segments' }).click();
  await title(ann, 'Shared segments');
  await panel(ann, 'New segment');
  await ann.getByLabel('Name', { exact: true }).fill('staff');
  await choose(ann, 'Who is in it', 'A list of ids');
  await button(ann, 'Save as a change request').click();
  await title(ann, 'Add segment staff');
  await ann.getByText('0 of 1 needed approvals.').waitFor();
  await look(ann, 'shared-request');
  await sidebar(ann).getByRole('link', { name: 'Back to mobile' }).click();
  await title(ann, 'mobile');
  await link(ann, 'Environments').click();
  await main(ann).getByRole('link', { name: 'development' }).click();
  await sidebar(ann).getByRole('link', { name: 'Segments' }).click();
  await title(ann, 'Segments in development');
  await link(ann, 'Change shared segments').click();
  await title(ann, 'Shared segments');
  await sidebar(ann).getByRole('link', { name: 'History' }).click();
  await title(ann, 'History of shared segments');
  await link(ann, 'JoinBud Gate').click();
  await ann
    .getByRole('list', { name: 'Environments of shop' })
    .getByRole('link', { name: 'development' })
    .click();
  await sidebar(ann).getByRole('link', { name: 'Back to environments' }).click();

  // Which features can go, and which are meant to stay.
  await sidebar(ann).getByRole('link', { name: 'Lifecycle' }).click();
  await title(ann, 'Lifecycle');
  await ann.getByRole('list', { name: 'Live' }).getByRole('link', { name: 'search.new' }).waitFor();
  await ann.getByRole('list', { name: 'New' }).getByRole('link', { name: 'assistant' }).click();
  await ann.getByRole('checkbox', { name: 'It stays for good' }).check();
  await button(ann, 'Save feature').click();
  await title(ann, 'Features');
  await sidebar(ann).getByRole('link', { name: 'Lifecycle' }).click();
  await ann.getByRole('list', { name: 'Permanent' }).waitFor();
  await look(ann, 'lifecycle');

  // Others are told what happens: a small receiver takes the place of another system.
  const messages: { type: string; text: string; signed: boolean }[] = [];
  let secret = '';
  const receiver = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request) {
      const body = await request.text();
      const { type, data } = JSON.parse(body);
      const [id, at, given] = ['id', 'timestamp', 'signature'].map((name) =>
        request.headers.get(`webhook-${name}`),
      );
      const sum = createHmac('sha256', Buffer.from(secret.replace('whsec_', ''), 'base64'));
      const signature = sum.update(`${id}.${at}.${body}`).digest('base64');
      messages.push({ type, text: data.text, signed: given === `v1,${signature}` });
      return new Response();
    },
  });
  await sidebar(ann).getByRole('link', { name: 'Integrations' }).click();
  await title(ann, 'Integrations');
  await button(ann, 'New webhook').click();
  await snap(ann, 'new-webhook');
  await ann.getByLabel('Name', { exact: true }).fill('Receiver');
  await ann.getByLabel('Address', { exact: true }).fill(`${receiver.url}hook`);
  await choose(ann, 'Format', 'JSON, signed');
  await ann.getByRole('checkbox', { name: 'Feature unhealthy or healthy again' }).check();
  await button(ann, 'Save webhook').click();
  secret = await ann.getByLabel('Secret of the webhook. It is shown only now').inputValue();
  await button(ann, 'Send a test').click();
  await button(ann, 'Last messages').click();
  await ann.getByText(/: Test\. Arrived$/).waitFor();
  assert(messages[0]?.type === 'test' && messages[0].signed, 'the test came, with a signature');
  await look(ann, 'integrations');

  // An environment has its own: webhooks that concern it, a warehouse and cohorts.
  const copied: Record<string, unknown>[] = [];
  let ready = false;
  const warehouse = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request) {
      const body = await request.text();
      if (!ready) return new Response('Table does not exist', { status: 404 });
      assert.equal(request.headers.get('x-clickhouse-key'), 'only-a-test');
      copied.push(
        ...body
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line)),
      );
      return new Response();
    },
  });
  await scopePage(ann, 'development');
  await sidebar(ann).getByRole('link', { name: 'Integrations' }).click();
  await title(ann, 'Integrations of development');
  await ann.getByRole('list', { name: 'Webhooks' }).getByText('Receiver').waitFor();
  await button(ann, 'Connect a warehouse').click();
  await ann.getByLabel('Address', { exact: true }).fill(warehouse.url.href);
  await ann.getByLabel('Database', { exact: true }).fill('analytics');
  await ann.getByLabel('User', { exact: true }).fill('gate');
  await ann.getByLabel('Password', { exact: true }).fill('only-a-test');
  await snap(ann, 'new-warehouse');
  await button(ann, 'Save warehouse').click();
  await ann.getByText('CREATE TABLE analytics.gate_events (').waitFor();
  await button(ann, 'Send a test').first().click();
  await ann.getByText(/^status 404: Table does not exist/).waitFor({ timeout: 15_000 });
  await look(ann, 'warehouse-fails');
  ready = true;
  await button(ann, 'Send a test').first().click();
  await ann.getByText('Connected', { exact: true }).waitFor({ timeout: 15_000 });
  assert.deepEqual(
    copied.map(({ event }) => event),
    ['$test', '$test'],
    'the row of the failed try came with the next one',
  );
  await choose(ann, 'Tool', 'Anything else');
  await look(ann, 'connections');
  await warehouse.stop(true);

  // A feature that comes and goes at repeating times, and where that is seen.
  await scopePage(ann, 'development');
  await link(ann, 'search.new').click();
  await title(ann, 'search.new');
  await ann.getByText('Nothing is planned. The rules apply at all times.').waitFor();
  await button(ann, 'Set start and end').click();
  await snap(ann, 'schedule-window');
  await button(ann, 'Cancel').click();
  await button(ann, 'Set repeating times').click();
  const repeating = ann.getByRole('dialog');
  await repeating.getByLabel('Time zone', { exact: true }).fill('Nowhere/Town');
  await button(ann, 'Save as a change request').last().click();
  await ann.getByText('The server does not know this time zone.').waitFor();
  await repeating.getByLabel('Time zone', { exact: true }).fill('UTC');
  await ann.keyboard.press('Tab');
  for (const day of ['Mon', 'Tue', 'Wed', 'Thu', 'Sat', 'Sun'])
    await repeating.getByRole('checkbox', { name: day }).check();
  await repeating.getByLabel('From', { exact: true }).fill('09:00');
  await repeating.getByLabel('To', { exact: true }).fill('17:30');
  await snap(ann, 'schedule-repeats');
  await button(ann, 'Save as a change request').last().click();
  await title(ann, 'Repeating times of search.new');
  await main(ann).getByText('Every day, 09:00 to 17:30 (UTC)').waitFor();
  await look(ann, 'repeats-request');
  await decide(ann, 'Publish', 'Only while we are here');
  await title(ann, 'History of development');
  await scopePage(ann, 'development');
  await link(ann, 'search.new').click();
  await ann.getByRole('list', { name: 'Next times' }).waitFor();
  await look(ann, 'schedule');
  await sidebar(ann).getByRole('link', { name: 'Calendar' }).click();
  await title(ann, 'Calendar of development');
  await button(ann, 'Month after').click();
  const month = ann.getByRole('table');
  await month.getByText('search.new').first().waitFor();
  const times = await month.getByRole('listitem').count();
  assert(times >= 28, `every day of the month has it, found ${times}`);
  await look(ann, 'calendar');
  await link(ann, 'Back to environments').click();
  await sidebar(ann).getByRole('link', { name: 'Calendar' }).click();
  await title(ann, 'Calendar');
  await ann.getByRole('table').getByText('search.new').first().waitFor();
  await look(ann, 'project-calendar');
  await scopePage(ann, 'development');

  // A key for monitoring, which can say how features are and nothing else.
  await link(ann, 'Back to environments').click();
  await link(ann, 'Back to all projects').click();
  await link(ann, 'API keys').click();
  await button(ann, 'New key').click();
  await ann.getByLabel('Name', { exact: true }).fill('alerts');
  await choose(ann, 'Project', 'shop', ann.getByRole('dialog'));
  await choose(ann, 'Role', /^Monitor/);
  await choose(ann, 'Environment', 'development', ann.getByRole('dialog'));
  await button(ann, 'Create key').click();
  const monitor = await ann.getByLabel('Key. It is shown only now').inputValue();
  const alerts = await ann.getByLabel('Address for alerts').inputValue();
  const report = async (healthy: boolean, reason: string) => {
    const response = await fetch(alerts, {
      method: 'POST',
      headers: { authorization: `Bearer ${monitor}`, 'content-type': 'application/json' },
      body: JSON.stringify({ feature: 'assistant', healthy, reason }),
    });
    assert.equal(response.status, 200, await response.text());
  };

  // A release goes on step by step, waits for a person, and stops when the feature is unhealthy.
  await scopePage(ann, 'development');
  await link(ann, 'Back to environments').click();
  await sidebar(ann).getByRole('link', { name: 'Pipelines' }).click();
  await title(ann, 'Pipelines');
  await look(ann, 'no-pipelines');
  await button(ann, 'New pipeline').click();
  await ann.getByLabel('Name', { exact: true }).fill('careful');
  const steps = ann.getByRole('list', { name: 'Steps' }).locator(':scope > li');
  for (const at of [0, 1, 2]) await choose(ann, 'Environment', 'development', steps.nth(at));
  await steps.nth(0).getByLabel('Then wait hours (optional)').fill('0');
  await steps.nth(0).getByRole('checkbox').check();
  await steps.nth(1).getByLabel('Percent', { exact: true }).fill('150');
  await button(ann, 'Save pipeline').click();
  await ann.getByText('Enter a percentage above 0 and below 100.').waitFor();
  await steps.nth(1).getByLabel('Percent', { exact: true }).fill('50');
  await snap(ann, 'new-pipeline');
  await button(ann, 'Save pipeline').click();
  await button(ann, 'Start release').click();
  await choose(ann, 'Feature', 'assistant', ann.getByRole('dialog'));
  await snap(ann, 'start-release');
  await ann.getByRole('dialog').getByRole('button', { name: 'Start release' }).click();
  const slow = { timeout: 30_000 };
  await button(ann, 'Continue').waitFor(slow);
  await look(ann, 'release-waits');
  await button(ann, 'Continue').click();
  await ann.getByText(/^Goes on .*, if nothing goes wrong$/).waitFor();
  await look(ann, 'pipelines');
  await scopePage(ann, 'development');
  await link(ann, 'assistant').click();
  await title(ann, 'assistant');
  await ann.getByText('brings on to more and more people').waitFor();
  await ann.getByRole('switch', { name: 'Switch it off when it becomes unhealthy' }).click();
  await ann.getByRole('switch', { checked: true }).waitFor();
  await report(false, 'Too many errors');
  await ann.reload();
  await ann.getByText(/^Too many errors · since/).waitFor();
  await button(ann, 'Lift the kill switch').waitFor();
  await look(ann, 'unhealthy');
  await link(ann, 'Back to environments').click();
  await sidebar(ann).getByRole('link', { name: 'Overview' }).click();
  await ann.getByRole('list', { name: 'Unhealthy' }).getByText('Too many errors').waitFor();
  await look(ann, 'overview-unhealthy');
  await sidebar(ann).getByRole('link', { name: 'Pipelines' }).click();
  await ann
    .getByRole('list', { name: 'Earlier releases' })
    .getByText('Stopped, because')
    .waitFor(slow);
  await look(ann, 'release-stopped');
  await scopePage(ann, 'development');
  await link(ann, 'assistant').click();
  await decide(ann, 'Mark as healthy');
  await ann.getByText('Nothing says that this feature causes trouble.').waitFor();
  assert(
    messages.some(({ type, text }) => type === 'health' && text.includes('assistant')),
    'the receiver knows that it is unhealthy',
  );
  assert(
    messages.every(({ signed }) => signed),
    'every message has a signature',
  );
  await receiver.stop(true);
  await link(ann, 'Back to environments').click();

  // The logs. The one of the project has every environment, and can be narrowed and saved.
  await sidebar(ann).getByRole('link', { name: 'Audit log' }).click();
  await title(ann, 'Audit log');
  const entries = ann.getByRole('list', { name: 'Audit log' }).getByRole('listitem');
  await entries.getByText('acme in production').first().waitFor();
  const everything = await entries.count();
  const menu = ann.getByRole('dialog', { name: 'Filters' });
  const tags = ann.getByRole('list', { name: 'Applied filters' });
  await button(ann, 'Filters').click();
  // A click of Playwright can scroll the page by itself, while the menu still opens or shrinks.
  await menu.getByRole('button', { name: 'Action' }).dispatchEvent('click');
  await menu.getByRole('searchbox').fill('switched');
  assert.equal(await ann.evaluate(() => scrollY), 0, 'the menu does not move the page');
  await menu.getByRole('checkbox', { name: 'Switched off', exact: true }).check();
  await snap(ann, 'filter-options');
  // Escape goes one step back, and nothing applies before the button.
  await ann.keyboard.press('Escape');
  await menu.getByText('1 selected').waitFor();
  assert.equal(await entries.count(), everything);
  await menu.getByRole('button', { name: 'Feature' }).click();
  await menu.getByRole('checkbox', { name: 'checkout.express' }).check();
  await menu.getByRole('button', { name: 'Apply' }).click();
  await menu.waitFor({ state: 'detached' });
  await tags.getByText('Switched off').waitFor();
  await entries.getByText('Payments fail').waitFor();
  assert(everything > 10 && (await entries.count()) === 1, 'only the kill switch is left');
  await look(ann, 'project-audit');
  // The address has the filters, and a tag opens the menu where it was chosen.
  await ann.reload();
  await tags.getByText('checkout.express').waitFor();
  assert.equal(await entries.count(), 1);
  await tags.getByRole('button', { name: 'Change: Switched off' }).click();
  await menu.getByRole('checkbox', { name: 'Switched off', exact: true }).waitFor();
  await ann.keyboard.press('Escape');
  await ann.keyboard.press('Escape');
  await menu.waitFor({ state: 'detached' });

  // Cards load what they show when they open, and not before.
  const asked: string[] = [];
  const listen = (request: { url(): string }) => asked.push(request.url());
  ann.on('request', listen);
  await entries.getByRole('button', { name: 'ann', exact: true }).hover();
  const person = ann.getByRole('dialog', { name: 'About ann' });
  await person.getByText('Latest in this project').waitFor();
  assert(asked.length > 0 && asked.every((url) => url.includes('ann')), `${asked}`);
  await snap(ann, 'card-person');
  await title(ann, 'Audit log');
  await ann.mouse.move(0, 0);
  await person.waitFor({ state: 'detached' });
  await entries.getByRole('link', { name: 'checkout.express' }).hover();
  await ann.getByText('One page instead of three').waitFor();
  await snap(ann, 'card-feature');
  await ann.mouse.move(0, 0);
  await entries.getByRole('link', { name: 'production' }).hover();
  await ann.getByText('Approvals needed').waitFor();
  await snap(ann, 'card-environment');
  await ann.mouse.move(0, 0);
  await ann.getByText('Approvals needed').waitFor({ state: 'detached' });
  ann.off('request', listen);
  const table = ann.waitForEvent('download');
  await button(ann, 'Export CSV').click();
  const saved = (await readFile(await (await table).path(), 'utf8')).split('\r\n');
  assert.equal(saved.length, 3, 'a heading, one entry and the end');
  assert.match(saved[1] ?? '', /,"ann","emergency\.kill","checkout\.express","production",/);
  await scopePage(ann, 'development');
  await choose(ann, 'Switch environment', 'production');
  await title(ann, 'Features in production');
  await sidebar(ann).getByRole('link', { name: 'Audit log' }).click();
  await title(ann, 'Audit log');
  await button(ann, 'Verify the log').click();
  await ann
    .getByRole('status')
    .filter({ hasText: /^All \d+ entries are intact/ })
    .waitFor();
  await look(ann, 'audit');
  // Find, with the keyboard only, and the menu of a phone inside an environment.
  await button(ann, 'Find').click();
  await ann.getByRole('searchbox', { name: 'Find' }).fill('check exp');
  await ann.getByRole('list', { name: 'Found' }).getByRole('link').waitFor();
  await snap(ann, 'find');
  await ann.keyboard.press('Enter');
  await title(ann, 'checkout.express');
  await ann.setViewportSize({ width: 640, height: 900 });
  await snap(ann, 'narrow');
  assert(
    await ann.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    'the bar fits the smallest tablet',
  );
  await ann.setViewportSize({ width: 375, height: 812 });
  await button(ann, 'Menu').click();
  await snap(ann, 'menu-environment');
  await button(ann, 'Account of ann').click();
  await ann.getByRole('radio', { name: 'Light' }).check();
  await snap(ann, 'user-menu-phone');
  await ann.getByRole('radio', { name: 'System' }).check();
  await ann.keyboard.press('Escape');
  await button(ann, 'Log out').waitFor({ state: 'detached' });
  await choose(ann, 'Switch environment', 'development', ann.getByRole('dialog'));
  await ann.keyboard.press('Escape');
  await title(ann, 'Features in development');
  await ann.setViewportSize({ width: 820, height: 1000 });
  await button(ann, 'Menu').click();
  await snap(ann, 'menu-tablet');
  // Back goes up one level at a time, and the menu stays open to show it. The keyboard stays there.
  await link(ann, 'Back to environments').press('Enter');
  await sidebar(ann).getByRole('link', { name: 'Tenants' }).waitFor();
  assert.equal(
    await ann.evaluate(() => document.activeElement?.getAttribute('aria-label')),
    'Back to all projects',
  );
  await snap(ann, 'menu-project');
  await sidebar(ann).getByRole('link', { name: 'Environments' }).click();
  await main(ann).getByRole('link', { name: 'development' }).click();
  await title(ann, 'Features in development');
  await ann.setViewportSize({ width: 375, height: 812 });
  await link(ann, 'Back to environments').click();
  await title(ann, 'Environments');
  await link(ann, 'Back to shop').click();
  await title(ann, 'shop');
  await button(ann, 'Menu').click();
  await ann.getByRole('dialog').getByRole('link', { name: 'Back to all projects' }).click();
  await sidebar(ann).getByRole('link', { name: 'Projects' }).waitFor();
  await ann.keyboard.press('Escape');
  await title(ann, 'Projects');
  await ann.setViewportSize({ width: 1280, height: 900 });
  await link(ann, 'Journal').click();
  await ann.getByText('created an API key').first().waitFor();
  await look(ann, 'journal');
  await button(ann, 'Filters').click();
  await menu.getByRole('button', { name: 'Action' }).click();
  await menu.getByRole('checkbox', { name: 'Created an API key' }).check();
  await menu.getByRole('button', { name: 'Apply' }).click();
  await ann.getByText('added a person').first().waitFor({ state: 'detached' });
  await ann
    .getByRole('list', { name: 'Journal' })
    .getByText('created an API key')
    .first()
    .waitFor();
  await tags.getByRole('button', { name: 'Remove the filter Action' }).click();
  await ann.getByText('added a person').first().waitFor();

  // A page with an address of its own survives signing out and in again.
  await scopePage(ann, 'production');
  await link(ann, 'checkout.express').click();
  await title(ann, 'checkout.express');
  await button(ann, 'Account of ann').click();
  await snap(ann, 'user-menu');
  await ann.getByRole('radio', { name: 'Dark' }).check();
  assert.equal(
    await ann.evaluate(() => getComputedStyle(document.body).backgroundColor),
    'rgb(0, 0, 0)',
    'the chosen theme is stronger than the one of the system',
  );
  await ann.reload();
  assert.equal(await ann.evaluate(() => document.documentElement.dataset.theme), 'dark');
  await button(ann, 'Account of ann').click();
  await ann.getByRole('radio', { name: 'System' }).check();
  await button(ann, 'Log out').click();
  await title(ann, 'Sign in');
  await look(ann, 'sign-in');
  await ann.getByLabel('Name').fill('ann');
  await ann.getByLabel('Password').fill('wrong');
  await button(ann, 'Sign in').click();
  await ann.getByText('The name or the password is wrong.').waitFor();
  await ann.getByLabel('Password').fill(password);
  await button(ann, 'Sign in').click();
  await title(ann, 'checkout.express');

  // Another person in the same tab, after the session of the first one ended by itself.
  await ann.context().clearCookies();
  await button(ann, 'Account of ann').click();
  await link(ann, 'Account settings').click();
  await title(ann, 'ann');
  await link(ann, 'People').click();
  await title(ann, 'Sign in');
  await ann.evaluate(() => Object.assign(window, { before: true }));
  await ann.getByLabel('Name').fill('ben');
  await ann.getByLabel('Password').fill(password);
  await button(ann, 'Sign in').click();
  await button(ann, 'Account of ben').waitFor();
  assert.equal(await ann.evaluate(() => 'before' in window), false, 'the page starts anew');

  // Browsers can install the console. Without the server it opens and says so, and what the
  // server answered is not kept.
  const chrome = await ann.context().newCDPSession(ann);
  const { errors, data } = await chrome.send('Page.getAppManifest');
  assert.deepEqual([errors, JSON.parse(data ?? '{}').name], [[], 'JoinBud Gate']);
  const { installabilityErrors } = await chrome.send('Page.getInstallabilityErrors');
  assert.deepEqual(
    installabilityErrors.map(({ errorId }) => errorId).filter((id) => id !== 'in-incognito'),
    [],
  );
  const kept = await ann.evaluate(async () => {
    await navigator.serviceWorker.ready;
    const requests = await (await caches.open('joinbud-gate')).keys();
    return requests.map(({ url }) => new URL(url).pathname);
  });
  assert.ok(kept.includes('/') && kept.includes('/app.js'));
  assert.ok(!kept.some((path) => path.startsWith('/api') || path.startsWith('/p/')), `${kept}`);
  assert.deepEqual(problems, [], 'no errors in the pages');
  server.kill();
  await server.exited;
  await ann.goto(ann.url());
  await ann.getByRole('alert').getByText('The server cannot be reached.').waitFor();
  await look(ann, 'unreachable');
  console.log('The console works in the browser.');
} catch (error) {
  for (const [i, page] of browser
    .contexts()
    .flatMap((context) => context.pages())
    .entries())
    if (process.env.GATE_SCREENSHOTS)
      await page.screenshot({ path: join(process.env.GATE_SCREENSHOTS, `failed-${i}.png`) });
  throw error;
} finally {
  await browser.close();
  await sample.close();
  server.kill();
  await server.exited;
  await rm(folder, { recursive: true });
}
