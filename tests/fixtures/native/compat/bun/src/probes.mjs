import { Database } from 'bun:sqlite';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Probes of what only Bun provides: `bun:sqlite`, `Bun.file` and `Bun.serve`. */
export async function runBunProbes() {
  const results = [];
  async function check(name, probe, run) {
    const start = performance.now();
    await run();
    results.push({ name, probe, status: 'passed', elapsedMs: performance.now() - start });
  }

  await check('bun:sqlite', 'bun-sqlite', () => {
    const db = new Database(':memory:');
    try {
      db.run('CREATE TABLE orders (id TEXT PRIMARY KEY, quantity INTEGER NOT NULL) STRICT');
      db.query('INSERT INTO orders VALUES (?, ?)').run('JB-17', 2);
      assert.equal(db.query('SELECT quantity FROM orders WHERE id = ?').get('JB-17').quantity, 2);
    } finally {
      db.close();
    }
  });
  await check('Bun.file', 'bun-file', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'joinbud-compat-bun-'));
    try {
      const file = join(directory, 'orders.json');
      await Bun.write(file, '{"orders":2}');
      assert.deepEqual(await Bun.file(file).json(), { orders: 2 });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
  await check('Bun.serve', 'bun-serve', async () => {
    const server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: () => Response.json({ orders: 2 }),
    });
    try {
      const response = await fetch(`http://127.0.0.1:${server.port}/orders`);
      assert.deepEqual(await response.json(), { orders: 2 });
    } finally {
      server.stop(true);
    }
  });
  return results;
}
