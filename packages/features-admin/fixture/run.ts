// Walks through one release in a real browser: a draft, a review by somebody else, publication,
// a customer's choice in Labs, a kill switch that reaches the open page, and the restore. Run with
// `bun run --cwd packages/features-admin test:browser`, after building the packages.
import assert from 'node:assert/strict';
import react from '@vitejs/plugin-react';
import type { Page, Route } from 'playwright-core';
import { withFixture } from '../../../scripts/delta/browser.ts';
import { createAdminClient } from '../src/index.ts';
import { createShopServer } from './server.ts';
import { demoUserHeader, scope } from './shop.ts';

const policy = {
  'app.home': { eligibility: { attribute: 'tenantId', op: 'eq', value: 'acme' } },
} as const;

await withFixture(
  import.meta.dir,
  'featuresAdmin',
  async (first) => {
    const problems: string[] = [];
    const address = new URL(first.url()).origin;
    const browser = first.context().browser();
    assert(browser);
    const open = async (query: string) => {
      const page = await browser.newPage();
      page.setDefaultTimeout(5_000);
      page.on('pageerror', (error) => problems.push(error.message));
      page.on('console', (message) => {
        // Chrome reports every refused request, and refusals are part of this story.
        if (message.type() === 'error' && !message.text().startsWith('Failed to load resource'))
          problems.push(message.text());
      });
      await page.goto(`${address}/?${query}`);
      return page;
    };
    /** Wait until the live region of a page contains a text. */
    const told = (page: Page, text: string) =>
      page.getByRole('status').filter({ hasText: text }).waitFor();
    const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
    /** Name of the element with the focus. */
    const focused = (page: Page) =>
      page.evaluate(() => document.activeElement?.role ?? document.activeElement?.textContent);
    const reload = async (page: Page) => {
      await button(page, 'Reload').click();
      await told(page, 'Reloaded.');
    };
    /** Reload the console until the clients have reported a revision. */
    const spread = async (page: Page, revision: number) => {
      const text = `2 of 2 clients that reported lately have revision ${revision}`;
      for (let tries = 0; !(await page.getByText(text).count()); tries++) {
        assert(tries < 50, text);
        await reload(page);
      }
    };
    const table = (page: Page, name: string) => page.getByRole('table', { name });
    const editor = (page: Page) => page.getByLabel('Policies as JSON');

    const as = (user: string) =>
      createAdminClient({
        baseUrl: `${address}/api`,
        scope,
        fetch: (url, init) =>
          fetch(url, { ...init, headers: { ...init.headers, [demoUserHeader]: user } }),
      });

    const customer = await open('user=uma&tenant=acme');
    const home = (name: string) => customer.getByRole('heading', { name, level: 1 }).waitFor();
    const labs = customer.getByRole('group', { name: 'Modernized homepage' });
    const tryIt = labs.getByRole('checkbox');
    await home('Classic home');
    await labs.getByText('It has not been released yet.').waitFor();
    assert(await tryIt.isDisabled(), 'an unreleased feature cannot be chosen');

    // A stored choice for a feature that this device lacks.
    const sketching = customer.getByRole('group', { name: 'Sketching' });
    await sketching.getByText('Your choice: on. In effect: off.').waitFor();
    await sketching
      .getByText('This device does not support it. We keep your choice, and it applies again')
      .waitFor();

    // Draft.
    const dana = await open('user=dana');
    await told(dana, 'Loaded.');
    await dana.getByText('or you may not read it.').waitFor();
    await button(dana, 'New draft').click();
    await told(dana, 'Created draft');
    assert.equal(await focused(dana), 'New draft', 'the focus stays on a button that remains');
    for (const name of ['Approve', 'Publish'])
      assert.equal(await button(dana, name).count(), 0, `${name} is not offered to a developer`);
    await editor(dana).fill('{"app.home": {}, "app.home": {}}');
    await button(dana, 'Save draft').click();
    await told(dana, 'duplicate-key');
    await editor(dana).fill(JSON.stringify({ 'app.home': { assign: 'huge' } }));
    await button(dana, 'Save draft').click();
    await told(dana, 'features.app.home.assign: invalid-value');
    assert.match(await editor(dana).inputValue(), /huge/, 'a refused text is kept');
    await editor(dana).fill('{"app.home": {}}');
    await button(dana, 'Save draft').click();
    await told(dana, 'Saved draft');

    // Review by another person, who must not approve what she has not seen.
    const rita = await open('user=rita');
    await told(rita, 'Loaded.');
    await editor(dana).fill(JSON.stringify(policy));
    await button(dana, 'Save draft').click();
    await told(dana, 'Saved draft');
    const approvals: string[] = [];
    rita.on('request', (request) => {
      if (request.url().endsWith('/approve')) approvals.push(request.url());
    });
    assert.equal(await table(rita, 'Changes in draft').getByText('tenantId').count(), 0);
    await button(rita, 'Approve').click();
    await told(rita, 'something was changed in the meantime');
    await table(rita, 'Changes in draft').getByText('tenantId').waitFor();
    await rita.getByText('No approvals yet.').waitFor();
    assert.equal(approvals.length, 1, 'a conflict is not repeated');
    await button(rita, 'Validate').click();
    await told(rita, 'is valid.');
    await rita.getByLabel('Evaluate with').selectOption({ index: 1 });
    await rita.getByLabel('Context as JSON').fill('{"tenantId": "acme"}');
    await button(rita, 'Evaluate').click();
    // Without a configuration the feature is unavailable, with the draft it is not.
    await table(rita, 'would change')
      .getByRole('cell', { name: '"classic" (unavailable)' })
      .waitFor();

    // Publication needs the approval.
    const olga = await open('user=olga');
    await told(olga, 'Loaded.');
    const draft = olga.getByRole('article');
    await draft.getByLabel('Reason').fill('Open the beta');
    await draft.getByRole('button', { name: 'Publish' }).click();
    await told(olga, 'The draft still needs an approval.');
    assert.equal(await draft.getByLabel('Reason').inputValue(), 'Open the beta');
    await rita.getByLabel('Note (optional)').fill('Looks right');
    await button(rita, 'Approve').click();
    await told(rita, 'Approved draft');
    await reload(olga);
    await draft.getByText('Approved by rita').waitFor();
    await draft.getByRole('button', { name: 'Publish' }).click();
    await told(olga, 'Published revision 1.');
    assert.equal(await draft.count(), 0, 'the draft is closed');
    assert.equal(await focused(olga), 'status', 'the focus moves on when its button is gone');

    // The customer joins. The page was open all the time.
    await labs.getByText('Your choice: none. In effect: off.').waitFor();
    await tryIt.check();
    await told(customer, 'Saved your choice for Modernized homepage.');
    await home('Modern home');
    await labs.getByText('Your choice: on. In effect: on.').waitFor();
    const other = await open('user=omar&tenant=other');
    await other.getByText('It is not offered to your organization.').waitFor();

    // Kill, after a second step.
    await spread(olga, 1);
    const emergency = olga.getByRole('region', { name: 'Emergency' });
    const flip = async (word: string) => {
      await emergency.getByLabel('Feature').selectOption(`app.home (${word.toLowerCase()})`);
      await emergency.getByLabel('Reason').fill(`${word} it`);
      await emergency.getByRole('button', { name: 'Continue' }).click();
      const step = emergency.getByRole('group', { name: `${word} app.home?` });
      await step.waitFor();
      assert.equal(await step.evaluate((node) => node === document.activeElement), true);
      return step;
    };
    await emergency.getByLabel('Feature').selectOption('app.home (kill)');
    await emergency.getByRole('button', { name: 'Continue' }).click();
    assert.equal(await emergency.getByRole('group').count(), 0, 'a reason is required');
    await (await flip('Kill')).getByRole('button', { name: 'Cancel' }).click();
    await reload(olga);
    await table(olga, 'kill switches')
      .getByRole('row', { name: /app\.home.*Not killed/ })
      .waitFor();
    await (await flip('Kill')).getByRole('button', { name: 'Kill now' }).click();
    await told(olga, 'Killed app.home in revision 2.');
    assert.equal(await focused(olga), 'status');

    await home('Classic home');
    await labs.getByText('Your choice: on. In effect: off.').waitFor();
    await spread(olga, 2);
    await labs.getByText('We switched it off for now. We keep your choice').waitFor();
    assert(await tryIt.isChecked(), 'the choice is kept');
    await customer.reload();
    await home('Classic home');
    await labs.getByText('Your choice: on. In effect: off.').waitFor();

    // Restore.
    await (await flip('Restore')).getByRole('button', { name: 'Restore now' }).click();
    await told(olga, 'Restored app.home in revision 3.');
    await home('Modern home');
    await labs.getByText('Your choice: on. In effect: on.').waitFor();

    // The rest of the console.
    await olga.getByLabel('Context as JSON').fill('{"tenantId": "acme"}');
    await button(olga, 'Evaluate').click();
    await table(olga, 'Decisions of revision 3')
      .getByRole('row', { name: 'app.home "classic" default' })
      .waitFor();
    await table(olga, 'due for review')
      .getByRole('row', { name: /app\.sketch.*review-due/ })
      .waitFor();
    const history = olga.getByRole('region', { name: 'Revisions' });
    await history.getByLabel('Roll back to revision').selectOption('1');
    await history.getByLabel('Reason').fill('Practice');
    await history.getByRole('button', { name: 'Roll back' }).click();
    await told(olga, 'Restored the policies of revision 1 as revision 4.');
    await button(olga, 'Verify the log').click();
    await told(olga, 'The audit log is intact.');
    const log = await table(olga, 'oldest first').getByRole('row').allTextContents();
    assert.deepEqual(
      log
        .slice(-5)
        .map(
          (row) => /(publish|emergency\.(?:kill|restore)|rollback|draft\.approve)/.exec(row)?.[0],
        ),
      ['draft.approve', 'publish', 'emergency.kill', 'emergency.restore', 'rollback'],
      'every entry is shown once',
    );

    // A tenant has its own revisions, and only the features it was given authority over.
    const tenant = await open('user=olga&tenant=acme');
    await told(tenant, 'Loaded.');
    await tenant.getByText('In a tenant, only drafts can be explored.').waitFor();
    await tenant.getByRole('combobox', { name: 'Feature' }).selectOption('app.home (kill)');
    await tenant.getByLabel('Reason').fill('Not wanted here');
    await button(tenant, 'Continue').click();
    await button(tenant, 'Kill now').click();
    await told(tenant, 'features.app.home: authority');
    assert.equal(await button(tenant, 'Kill now').count(), 1, 'a refused step stays open');

    // Text that was typed is not lost, and does not replace what somebody else saved.
    await button(dana, 'New draft').click();
    await told(dana, 'Created draft');
    const twin = await open('user=dana');
    await told(twin, 'Loaded.');
    await editor(twin).fill('{"app.sketch": {}}');
    await editor(dana).fill('{}');
    await button(dana, 'Save draft').click();
    await told(dana, 'Saved draft');
    for (let i = 0; i < 2; i++) {
      await button(twin, 'Save draft').click();
      await told(twin, 'something was changed in the meantime');
      assert.equal(await editor(twin).inputValue(), '{"app.sketch": {}}');
    }
    await button(twin, 'replace my text with the saved draft').click();
    assert.equal(await editor(twin).inputValue(), '{}');
    assert(await editor(twin).evaluate((node) => node === document.activeElement));
    // Saved text is not called unsaved, however it is formatted.
    await editor(twin).fill('{"app.home":{}}');
    await button(twin, 'Save draft').click();
    await told(twin, 'Saved draft');
    await editor(twin).fill('{"app.home":{}} ');
    await editor(twin).fill('{"app.home":{}}');
    const [saved] = await as('dana').drafts();
    assert(saved);
    await as('dana').updateDraft(saved.id, saved.digest, {});
    await reload(twin);
    assert.equal(await editor(twin).inputValue(), '{}', 'nothing unsaved, so the new one is shown');

    // Approved content that the operator has not seen is not published.
    await reload(olga);
    const [shown] = await as('dana').drafts();
    assert(shown);
    const swapped = await as('dana').updateDraft(shown.id, shown.digest, policy);
    await as('rita').approve(swapped.id, swapped.digest);
    await draft.getByLabel('Reason').fill('Looks empty');
    await draft.getByRole('button', { name: 'Publish' }).click();
    await told(olga, 'something was changed in the meantime');
    assert.equal((await as('olga').config()).revision, 4, 'nothing was published');

    // A lapsed kill switch protects nobody, so killing again must be possible at once.
    const untilMs = Date.now() + 300;
    await as('olga').emergency({ feature: 'app.home', killed: true, reason: 'Short', untilMs });
    await customer.waitForTimeout(400);
    await reload(olga);
    await table(olga, 'kill switches').getByText('Lapsed at').waitFor();
    await (await flip('Kill')).getByRole('button', { name: 'Kill now' }).click();
    await told(olga, 'Killed app.home in revision 6.');
    await flip('Restore');

    // A proxy that gives up does not know what the control plane did.
    await olga.route('**/emergency', (route) =>
      route.fulfill({ status: 504, body: '<h1>Gateway timeout</h1>' }),
    );
    await button(olga, 'Restore now').click();
    await told(olga, 'Restore app.home: No usable answer');
    await told(olga, 'It is unknown whether the action was done.');

    // A failed reload says nothing about an action that succeeded.
    await olga.route('**/propagation', (route) => route.abort());
    await button(olga, 'Verify the log').click();
    await told(olga, 'The audit log is intact.');
    const outcome = (await olga.getByRole('status').textContent()) ?? '';
    assert.match(outcome, /could not be loaded/);
    assert.doesNotMatch(outcome, /unknown/);

    // Neither a part that cannot be loaded nor a request without an answer blocks a kill switch.
    await olga.unroute('**/emergency');
    await olga.route('**/audit/verification', () => {});
    await olga.reload();
    await told(olga, 'Loaded. A part could not be loaded.');
    await button(olga, 'Verify the log').click();
    await button(olga, 'Reload').click();
    await told(olga, 'Still busy with the previous action.');
    await (await flip('Restore')).getByRole('button', { name: 'Restore now' }).click();
    await told(olga, 'Restored app.home in revision 7.');

    // Emergencies side by side. Each is sent once, and no outcome hides another.
    const ops = await open('user=olga');
    await told(ops, 'Loaded.');
    const region = ops.getByRole('region', { name: 'Emergency' });
    const step = async (choice: string, name: string) => {
      await region.getByLabel('Feature').selectOption(choice);
      await region.getByLabel('Reason').fill(`For ${name}`);
      await region.getByRole('button', { name: 'Continue' }).click();
      await region.getByRole('group', { name: `${name}?` }).waitFor();
    };
    const before = (await as('olga').revisions())[0]?.revision ?? 0;
    const waiting: (() => void)[] = [];
    await ops.route('**/emergency', async (route) => {
      await new Promise<void>((resolve) => waiting.push(resolve));
      await route.continue();
    });
    const sent = async (count: number) => {
      for (let tries = 0; waiting.length < count; tries++) {
        assert(tries < 100, `${count} emergencies sent`);
        await ops.waitForTimeout(20);
      }
    };
    await step('app.home (kill)', 'Kill app.home');
    await button(ops, 'Kill now').focus();
    await ops.keyboard.press('Enter');
    await ops.keyboard.press('Enter');
    await ops.getByText('Waiting for the answer.').waitFor();
    // Asked again before the answer, it is still the same one.
    await button(ops, 'Cancel').click();
    await step('app.home (kill)', 'Kill app.home');
    await ops.getByText('Waiting for the answer.').waitFor();
    await step('app.sketch (kill)', 'Kill app.sketch');
    await sent(1);
    waiting[0]?.();
    await told(ops, `Killed app.home in revision ${before + 1}.`);
    await region.getByRole('group', { name: 'Kill app.sketch?' }).waitFor();
    assert.equal(await region.getByLabel('Reason').inputValue(), 'For Kill app.sketch');
    assert.equal(waiting.length, 1, 'a second press sends nothing');
    // While the page still loads after an emergency, its outcome stays.
    await ops.route('**/audit?*', () => {});
    await button(ops, 'Kill now').click();
    await sent(2);
    waiting[1]?.();
    await told(ops, `Killed app.sketch in revision ${before + 2}.`);
    await button(ops, 'Reload').click();
    await told(ops, 'Still busy');
    await told(ops, `Killed app.sketch in revision ${before + 2}.`);

    // A part that never answers does not keep the emergency form away.
    const slow = await browser.newPage();
    slow.setDefaultTimeout(5_000);
    await slow.route('**/propagation', () => {});
    await slow.goto(`${address}/?user=olga`);
    const choice = slow.getByRole('region', { name: 'Emergency' }).getByLabel('Feature');
    await choice.waitFor();
    // A choice that somebody else made is not replaced by another feature.
    const page = await open('user=olga');
    await told(page, 'Loaded.');
    await page.getByRole('combobox', { name: 'Feature' }).selectOption('app.home (restore)');
    for (const feature of ['app.home', 'app.sketch'])
      await as('olga').emergency({ feature, killed: false, reason: 'Over' });
    await reload(page);
    assert.equal(await page.getByRole('combobox', { name: 'Feature' }).inputValue(), '');
    // More than one page of new entries.
    const { id: many } = await as('dana').createDraft({});
    for (let i = 0; i < 55; i++) {
      await as('olga').schedule(many, Date.now() + 1e9, 'Later');
      await as('olga').schedule(many, undefined, 'Never');
    }
    await reload(page);
    const entries = await as('olga').verifyAudit();
    assert(entries.ok);
    await table(page, 'oldest first')
      .getByRole('row', { name: new RegExp(`^${entries.length} `) })
      .waitFor();

    // Text that was typed survives a failed load, and the end of its draft.
    const writer = await open('user=dana');
    await told(writer, 'Loaded.');
    const mine = writer.getByRole('article', { name: `Draft ${many}` });
    await mine.getByLabel('Policies as JSON').fill('{"mine": 1}');
    await writer.route('**/drafts', (route) => route.abort());
    await button(writer, 'Reload').click();
    await told(writer, 'A part could not be loaded.');
    assert.equal(await mine.getByLabel('Policies as JSON').inputValue(), '{"mine": 1}');
    await writer.unroute('**/drafts');
    await as('dana').archiveDraft(many);
    await reload(writer);
    assert.equal(
      await writer.getByLabel(`Draft ${many} is closed.`).inputValue(),
      '{"mine": 1}',
      'unsaved text outlives the draft',
    );
    await button(writer, 'Discard the text').click();
    await told(writer, 'Discarded the text');
    assert.equal(await focused(writer), 'status');
    assert.equal(await writer.getByLabel(`Draft ${many} is closed.`).count(), 0);

    // The page may show a saved draft before the answer to the save arrives.
    const eve = await open('user=eve');
    await told(eve, 'Loaded.');
    const [target] = await as('eve').drafts();
    assert(target);
    const own = eve.getByRole('article', { name: `Draft ${target.id}` });
    const policies = own.getByLabel('Policies as JSON');
    const foreign = own.getByText('Somebody else changed this draft');
    /** Press save, and kill or restore a feature, which loads the page before the answer. */
    const overtaken = async (
      kind: 'Kill' | 'Restore',
      text: string,
      meanwhile = async () => {},
    ) => {
      let release = () => {};
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      let stored = () => {};
      const done = new Promise<void>((resolve) => {
        stored = resolve;
      });
      await eve.route(`**/drafts/${target.id}`, async (route) => {
        const response = await route.fetch();
        stored();
        await held;
        await route.fulfill({ response });
      });
      await policies.fill(text);
      await own.getByRole('button', { name: 'Save draft' }).click();
      await done;
      await meanwhile();
      const digest = (await as('eve').drafts()).find(({ id }) => id === target.id)?.digest;
      const choice = `app.sketch (${kind.toLowerCase()})`;
      await eve.getByRole('combobox', { name: 'Feature' }).selectOption(choice);
      await eve.getByRole('region', { name: 'Emergency' }).getByLabel('Reason').fill('Now');
      const loaded = eve.waitForResponse(
        async (response) =>
          response.url().endsWith('/drafts') && (await response.text()).includes(`${digest}`),
      );
      await button(eve, 'Continue').click();
      await button(eve, `${kind} now`).click();
      await loaded;
      await told(eve, `${kind === 'Kill' ? 'Killed' : 'Restored'} app.sketch`);
      await eve.waitForTimeout(100);
      return async () => {
        release();
        await told(eve, 'Saved draft');
        await eve.unroute(`**/drafts/${target.id}`);
      };
    };
    const save = async (text: string) => {
      await policies.fill(text);
      await own.getByRole('button', { name: 'Save draft' }).click();
      await told(eve, 'Saved draft');
      assert.equal(await foreign.count(), 0);
    };
    let answer = await overtaken('Kill', '{"app.sketch":{}}');
    assert.equal(await foreign.count(), 0, 'the own save is not that of somebody else');
    await answer();
    assert.equal(await foreign.count(), 0);
    await save('{}');
    // Text that was typed back to the original is still text that nobody saved.
    answer = await overtaken('Restore', '{"app.sketch":{}}', () => policies.fill('{}'));
    await answer();
    assert.equal(await policies.inputValue(), '{}');
    await save('{}');
    // A late answer does not bring an older version back, and text that was typed back to the
    // original is not replaced by what somebody else wrote.
    answer = await overtaken('Kill', '{"app.sketch":{}}', async () => {
      const mine = (await as('dana').drafts()).find(({ id }) => id === target.id);
      assert(mine);
      await as('dana').updateDraft(mine.id, mine.digest, { 'app.home': {} });
      await policies.fill('{}');
    });
    await foreign.waitFor();
    assert.equal(await policies.inputValue(), '{}');
    await button(eve, 'replace my text with the saved draft').click();
    await policies.fill('{"app.home":{},"app.sketch":{}}');
    await answer();
    await eve.waitForFunction(() => !document.querySelector('[aria-busy="true"]'));
    assert.equal(await foreign.count(), 0, 'the text started from the newest version');
    await save('{}');
    // Somebody puts the previous content back, which has the previous digest.
    answer = await overtaken('Restore', '{"app.sketch":{}}', async () => {
      const mine = (await as('dana').drafts()).find(({ id }) => id === target.id);
      assert(mine);
      await as('dana').updateDraft(mine.id, mine.digest, {});
    });
    await answer();
    await eve.waitForFunction(() => !document.querySelector('[aria-busy="true"]'));
    assert.equal(await policies.inputValue(), '{}', 'the stored version is shown');
    await save('{"app.home":{}}');
    await save('{}');
    // The own save is known although more was typed since.
    answer = await overtaken('Kill', '{"app.sketch":{}}', () =>
      policies.fill('{"app.sketch":{},"app.home":{}}'),
    );
    assert.equal(await foreign.count(), 0, 'the text that was sent is the own save');
    await answer();
    await save('{}');
    // After a refusal, the previous text is still the stored one.
    await policies.fill('{"app.home":{"assign":"huge"}}');
    await own.getByRole('button', { name: 'Save draft' }).click();
    await told(eve, 'invalid');
    await eve.waitForFunction(() => !document.querySelector('[aria-busy="true"]'));
    await policies.fill('{}');
    const theirs = (await as('dana').drafts()).find(({ id }) => id === target.id);
    assert(theirs);
    await as('dana').updateDraft(theirs.id, theirs.digest, { 'app.home': {} });
    await reload(eve);
    assert.equal(await foreign.count(), 0, 'nothing is unsaved');
    // Text that is nested too deeply to compare does not end the page.
    await policies.fill('['.repeat(20_000) + ']'.repeat(20_000));
    await as('dana').updateDraft(
      theirs.id,
      (await as('dana').drafts()).find(({ id }) => id === target.id)?.digest ?? '',
      {},
    );
    await reload(eve);
    await foreign.waitFor();
    await button(eve, 'replace my text with the saved draft').click();
    // Nor is it somebody else's when the answer is lost, twice.
    const idle = () => eve.waitForFunction(() => !document.querySelector('[aria-busy="true"]'));
    const lost = async (store: (request: Route) => Promise<unknown>) => {
      await eve.route(`**/drafts/${target.id}`, async (route) => {
        await store(route);
        await route.fulfill({ status: 504 });
      });
      await own.getByRole('button', { name: 'Save draft' }).click();
      await told(eve, 'It is unknown whether the action was done.');
      await idle();
      await eve.unroute(`**/drafts/${target.id}`);
    };
    await policies.fill('{"app.sketch":{}}');
    await lost((route) => route.fetch());
    await lost((route) => route.fetch());
    assert.equal(await foreign.count(), 0);
    const known = (await as('dana').drafts()).find(({ id }) => id === target.id);
    assert(known);
    await as('dana').updateDraft(known.id, known.digest, {});
    await reload(eve);
    assert.equal(await foreign.count(), 0, 'nothing was unsaved');
    assert.equal(await policies.inputValue(), '{}');
    // Stored only after a later save was refused.
    const earlier = (await as('dana').drafts()).find(({ id }) => id === target.id);
    assert(earlier);
    await policies.fill('{"app.home":{}}');
    await lost(async () => {});
    await policies.fill('{"app.home":{"assign":"huge"}}');
    await own.getByRole('button', { name: 'Save draft' }).click();
    await told(eve, 'invalid');
    await idle();
    await policies.fill('{}');
    await as('eve').updateDraft(target.id, earlier.digest, { 'app.home': {} });
    await reload(eve);
    assert.equal(await policies.inputValue(), '{}', 'typed text is not replaced');
    assert.equal(await foreign.count(), 0, 'the own save arrived late');
    await save('{}');

    // A first load that fails late does not replace what was told since.
    const late = await browser.newPage();
    late.setDefaultTimeout(5_000);
    let fail: (() => Promise<void>) | undefined;
    await late.route('**/revisions', (route) => {
      if (fail) return route.continue();
      fail = () => route.abort();
    });
    const asked = late.waitForRequest('**/revisions');
    await late.goto(`${address}/?user=olga`);
    await asked;
    await late.waitForTimeout(50);
    await button(late, 'Reload').click();
    await told(late, 'Reloaded.');
    assert(fail);
    await fail();
    await late.waitForTimeout(100);
    assert.equal(await late.getByRole('status').textContent(), 'Reloaded.');

    // Policies of features that are gone would make every new draft invalid.
    await dana.route('**/revisions', async (route) => {
      const response = await route.fetch();
      const [newest, ...older] = await response.json();
      const content = { ...newest.content, 'app.gone': { assign: true } };
      await route.fulfill({ response, json: [{ ...newest, content }, ...older] });
    });
    // A legal name that every object inherits.
    await dana.route('**/manifest', async (route) => {
      const response = await route.fetch();
      const manifest = await response.json();
      const features = { ...manifest.features, toString: manifest.features['app.sketch'] };
      await route.fulfill({ response, json: { ...manifest, features } });
    });
    await reload(dana);
    await table(dana, 'kill switches')
      .getByRole('row', { name: /^toString boolean drawing None Not killed$/ })
      .waitFor();
    await button(dana, 'New draft').click();
    await told(dana, 'no longer fit the definitions: app.gone.');

    assert.deepEqual(problems, [], 'no page reported a problem');
    console.log('features-admin browser fixture: all checks passed');
  },
  [react(), createShopServer()],
);
