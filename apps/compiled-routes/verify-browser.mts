import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { originalPositionFor, TraceMap } from '@jridgewell/trace-mapping';
import { chromium } from 'playwright-core';

const root = import.meta.dir;
const browser = await chromium.launch({
  channel: process.env.CHROME_PATH ? undefined : 'chrome',
  executablePath: process.env.CHROME_PATH,
  headless: true,
});
try {
  for (const mode of ['explicit', 'react-compiler']) {
    const build = Bun.spawnSync(
      ['bun', '--bun', 'vite', 'build', '--config', 'react.config.mts', '--mode', mode],
      { cwd: root },
    );
    assert.equal(build.exitCode, 0, build.stderr.toString());
    const dir = join(root, 'dist', mode),
      file = readdirSync(join(dir, 'assets')).find((n) => n.endsWith('.js'));
    assert(file);
    const path = join(dir, 'assets', file),
      code = readFileSync(path, 'utf8'),
      sourceMap = new TraceMap(JSON.parse(readFileSync(`${path}.map`, 'utf8')));
    assert.equal(
      code.includes('compiler-runtime'),
      mode === 'react-compiler',
      'React Compiler on/off evidence',
    );
    assert(!code.includes('JOINBUD_DEAD_SENTINEL'));
    assert(code.includes('JOINBUD_EVALUATION_SENTINEL'));
    const line = code.split('\n').findIndex((l) => l.includes('suspend ? wait() : label'));
    assert(line >= 0);
    const original = originalPositionFor(sourceMap, {
      line: line + 1,
      column: code.split('\n')[line].indexOf('wait()'),
    });
    assert(original.source?.endsWith('automatic.tsx'));
    assert(
      readFileSync(join(root, 'automatic.tsx'), 'utf8')
        .split('\n')
        [(original.line ?? 0) - 1]?.includes('wait()'),
    );
    const server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch(req) {
        const name = decodeURIComponent(new URL(req.url).pathname);
        return new Response(Bun.file(resolve(dir, `.${name === '/' ? '/index.html' : name}`)));
      },
    });
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    let evaluations = 0;
    page.on('console', (m) => {
      if (m.text() === 'JOINBUD_EVALUATION_SENTINEL') evaluations++;
    });
    async function both(text: string) {
      for (const id of ['automatic', 'explicit'])
        await page.locator(`#${id}`).getByRole('button', { name: text, exact: true }).waitFor();
    }
    // Record every DOM text the page ever shows, so an abandoned render cannot leak unnoticed.
    await page.addInitScript(() => {
      const seen: string[] = [];
      Object.assign(globalThis, { seen });
      new MutationObserver(() => seen.push(document.body?.textContent ?? '')).observe(document, {
        subtree: true,
        childList: true,
        characterData: true,
      });
    });
    try {
      await page.goto(server.url.href);
      await both('First Owner 1 0');
      await page.getByRole('button', { name: 'Primary source' }).click();
      await both('First Owner 2 0');
      await page.locator('#automatic button').click();
      await page.locator('#explicit button').click();
      await both('First Owner 2 1');
      await page.getByRole('button', { name: 'Props' }).click();
      await both('Changed Owner 2 1');
      await page.getByRole('button', { name: 'Branch' }).click();
      await both('Changed Owner 10 1');
      await page.getByRole('button', { name: 'Alternate source' }).click();
      await both('Changed Owner 11 1');
      await page.getByRole('button', { name: 'Suspend', exact: true }).click();
      await page.locator('#automatic').getByText('Waiting').waitFor();
      await page.getByRole('button', { name: 'Alternate source' }).click();
      await page.getByRole('button', { name: 'Suspend', exact: true }).click();
      await both('Changed Owner 12 1');
      await page.locator('#shared').getByText('shared:Changed').waitFor();
      // A suspending transition is abandoned by a later one; its props never commit.
      await page.getByRole('button', { name: 'Abandon' }).click();
      await page.waitForTimeout(200);
      await both('Changed Owner 12 1');
      await page.getByRole('button', { name: 'Settle' }).click();
      await both('Settled Owner 12 1');
      await page.locator('#shared').getByText('shared:Settled').waitFor();
      // A3: statements after the hooks, compiled and by hand, after every signal and prop change.
      const board = (id: string) => page.locator(`#board-${id}`).innerHTML();
      async function boards(expected: string) {
        // Both sides must show `expected` and the same markup; React commits them separately.
        await page
          .waitForFunction((text) => {
            const [a, b] = ['automatic', 'explicit'].map(
              (id) => document.querySelector(`#board-${id}`)?.innerHTML ?? '',
            );
            return a === b && a.includes(text);
          }, expected)
          .catch(async (e) => {
            assert.equal(await board('automatic'), await board('explicit'));
            throw e;
          });
      }
      async function press(name: string) {
        for (const id of ['automatic', 'explicit'])
          await page.locator(`#board-${id}`).getByRole('button', { name, exact: true }).click();
      }
      await boards('apple');
      await press('Add 1');
      await boards('item1');
      await page.getByRole('button', { name: 'Filter', exact: true }).click();
      await boards('Add 2');
      assert(!(await board('automatic')).includes('apple'), 'the filter hides apple');
      await press('Mode list');
      await boards('Mode count');
      await page.getByRole('button', { name: 'Filter', exact: true }).click();
      await boards('Hidden 2');
      await page.getByRole('button', { name: 'Filter', exact: true }).click();
      await boards('Mode count');
      await press('Add 2');
      await boards('Add 3');
      await press('Mode count');
      await boards('item2');
      const seen = await page.evaluate(() => (globalThis as unknown as { seen: string[] }).seen);
      assert(seen.length > 0);
      assert(!seen.some((text) => text.includes('Abandoned')), 'abandoned transition props leaked');
      assert.deepEqual(errors, []);
      assert.equal(evaluations, 1);
      console.log(
        mode,
        browser.version(),
        'verified equivalent explicit and transformed state, DI, fresh props, dynamic reads, Suspense recovery, abandoned-transition isolation and statements after the hooks (locals, early return, loop, switch); source map and provider decisions verified.',
      );
    } catch (e) {
      console.error(await page.locator('body').textContent(), errors);
      throw e;
    } finally {
      await page.close();
      await server.stop(true);
    }
  }
} finally {
  await browser.close();
}
