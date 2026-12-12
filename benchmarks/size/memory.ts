import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

const root = resolve(import.meta.dir, '../..'),
  app = resolve(root, 'apps/ownership');
const extended = process.argv.includes('--extended');
const batchSize = extended ? 100 : 25;
const batches = extended ? 20 : 11;
const replacements = batchSize * batches;
const server = await preview({
  root: app,
  logLevel: 'warn',
  preview: { host: '127.0.0.1', port: 0, open: false },
});
try {
  const address = server.httpServer.address();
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
    await page.waitForFunction(() => window.joinbudFixture?.firstLog.activated === 1);
    const session = await page.context().newCDPSession(page);
    const samples = [];
    async function inventory() {
      const chunks: string[] = [];
      const append = ({ chunk }: { chunk: string }) => chunks.push(chunk);
      session.on('HeapProfiler.addHeapSnapshotChunk', append);
      try {
        await session.send('HeapProfiler.takeHeapSnapshot', { reportProgress: false });
      } finally {
        session.off('HeapProfiler.addHeapSnapshotChunk', append);
      }
      const snapshot = JSON.parse(chunks.join(''));
      const { node_fields: fields, node_types: types } = snapshot.snapshot.meta;
      const typeIndex = fields.indexOf('type');
      const nameIndex = fields.indexOf('name');
      const sizeIndex = fields.indexOf('self_size');
      const groups = new Map<string, { count: number; bytes: number }>();
      for (let i = 0; i < snapshot.nodes.length; i += fields.length) {
        const type = types[typeIndex][snapshot.nodes[i + typeIndex]];
        const name = ['object', 'native'].includes(type)
          ? `${type} ${snapshot.strings[snapshot.nodes[i + nameIndex]]}`
          : type;
        const group = groups.get(name) ?? { count: 0, bytes: 0 };
        group.count++;
        group.bytes += snapshot.nodes[i + sizeIndex];
        groups.set(name, group);
      }
      return groups;
    }
    const inventories = [];
    for (let block = 0; block < batches; block++) {
      await page.evaluate(async (count) => {
        for (let i = 0; i < count; i++) {
          const button = [...document.querySelectorAll<HTMLButtonElement>('#first button')].find(
            (b) => b.textContent === 'Replace owner',
          );
          if (!button) throw new Error('Owner replacement button unavailable');
          const before = window.joinbudFixture.firstLog.disposed;
          button.click();
          const deadline = performance.now() + 3000;
          while (window.joinbudFixture.firstLog.disposed === before) {
            if (performance.now() > deadline) throw new Error('Replaced owner never finalized');
            await new Promise(requestAnimationFrame);
          }
        }
      }, batchSize);
      await session.send('HeapProfiler.collectGarbage');
      const heap = await session.send('Runtime.getHeapUsage');
      const counts = await page.evaluate(() => ({ ...window.joinbudFixture.firstLog }));
      assert.equal(counts.disposed, (block + 1) * batchSize);
      assert.equal(counts.activated - counts.stopped, 1);
      samples.push({
        replacements: counts.disposed,
        usedBytes: heap.usedSize,
        allocatedBytes: heap.totalSize,
        ...(extended ? await session.send('Memory.getDOMCounters') : {}),
      });
      if (extended && (block === 0 || block === batches - 1)) inventories.push(await inventory());
    }
    await page.evaluate(() => window.joinbudFixture.unmountFirst());
    await page.waitForFunction(
      (expected) => window.joinbudFixture.firstLog.disposed === expected,
      replacements + 1,
    );
    await session.send('HeapProfiler.collectGarbage');
    const final = await page.evaluate(() => ({ ...window.joinbudFixture.firstLog }));
    assert.equal(final.activated, final.stopped);
    assert.deepEqual(errors, []);
    const inputs: Record<string, string> = {};
    for (const file of new Bun.Glob('**/*.js').scanSync({ cwd: resolve(app, 'dist') }))
      inputs[file] = createHash('sha256')
        .update(await readFile(resolve(app, 'dist', file)))
        .digest('hex');
    await mkdir(resolve(root, 'test-results'), { recursive: true });
    const retainedGroups = [];
    if (inventories.length === 2) {
      const [start, end] = inventories;
      for (const key of new Set([...start.keys(), ...end.keys()])) {
        const before = start.get(key);
        const after = end.get(key);
        retainedGroups.push({
          name: key,
          countChange: (after?.count ?? 0) - (before?.count ?? 0),
          bytesChange: (after?.bytes ?? 0) - (before?.bytes ?? 0),
        });
      }
      retainedGroups.sort((a, b) => b.bytesChange - a.bytesChange);
    }
    await writeFile(
      resolve(
        root,
        extended ? 'test-results/owner-memory-extended.json' : 'test-results/owner-memory.json',
      ),
      `${JSON.stringify({ chrome: browser.version(), inputs, method: `One production page and two independent roots. ${batches} batches of ${batchSize} owner replacements. Chrome DevTools requests GC after each batch. usedBytes is JS heap usage and excludes native/RSS memory. Scope counters are deterministic. Heap variation across batches is descriptive.`, samples, ...(extended ? { largestHeapSnapshotGroupIncreases: retainedGroups.slice(0, 20) } : {}), final, otherRoot: await page.evaluate(() => ({ ...window.joinbudFixture.secondLog })) }, null, 2)}\n`,
    );
    console.log(
      `${replacements} owner replacements, ${final.disposed} final disposals and ${samples.length} post-GC heap readings.`,
    );
  } finally {
    await browser.close();
  }
} finally {
  await server.close();
}
