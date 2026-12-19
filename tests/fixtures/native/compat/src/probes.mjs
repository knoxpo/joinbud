import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, get } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import Decimal from 'decimal.js';
import { groupBy } from 'lodash-es';
import { z } from 'zod';

export async function runProbes(Scanner) {
  const results = [];
  async function check(name, probe, run) {
    const start = performance.now();
    await run();
    results.push({ name, probe, status: 'passed', elapsedMs: performance.now() - start });
  }

  await check('lodash-es', 'utility', () => {
    assert.deepEqual(
      groupBy(['open', 'closed', 'overdue'], (status) => status[0]),
      {
        o: ['open', 'overdue'],
        c: ['closed'],
      },
    );
  });
  await check('zod', 'validation', () => {
    const order = z.object({ id: z.string(), quantity: z.number().int().positive() });
    assert.deepEqual(order.parse({ id: 'JB-17', quantity: 2 }), { id: 'JB-17', quantity: 2 });
    assert.equal(order.safeParse({ id: 'JB-17', quantity: -1 }).success, false);
  });
  await check('decimal.js', 'decimal', () => {
    assert.equal(new Decimal('0.1').plus('0.2').toFixed(2), '0.30');
  });
  await check('node:fs/promises', 'filesystem', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'joinbud-compat-'));
    try {
      const file = join(directory, 'orders.json');
      await writeFile(file, '{"orders":2}');
      assert.equal(await readFile(file, 'utf8'), '{"orders":2}');
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
  await check('node:buffer', 'buffer', () => {
    assert.equal(Buffer.from('ORD-4001').toString('hex'), '4f52442d34303031');
  });
  await check('node:crypto', 'digest', () => {
    assert.equal(
      createHash('sha256').update('abc').digest('hex'),
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });
  await check('node:http', 'http', async () => {
    const server = createServer((_request, response) => {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end('{"orders":2}');
    });
    try {
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      const { port } = server.address();
      const response = await new Promise((resolve, reject) => {
        const request = get({ host: '127.0.0.1', port, path: '/orders' }, (result) => {
          result.setEncoding('utf8');
          let body = '';
          result.on('data', (chunk) => {
            body += chunk;
          });
          result.on('end', () => resolve({ status: result.statusCode, body }));
          result.on('error', reject);
        });
        request.on('error', reject);
        request.setTimeout(3000, () => request.destroy(new Error('Loopback HTTP timed out')));
      });
      assert.deepEqual(response, { status: 200, body: '{"orders":2}' });
    } finally {
      if (server.listening) {
        await new Promise((resolve) => server.close(resolve));
      }
    }
  });
  await check('node:sqlite', 'sqlite', () => {
    const db = new DatabaseSync(':memory:');
    try {
      db.exec('CREATE TABLE orders (id TEXT PRIMARY KEY, quantity INTEGER NOT NULL) STRICT');
      db.prepare('INSERT INTO orders VALUES (?, ?)').run('JB-17', 2);
      assert.equal(db.prepare('SELECT quantity FROM orders WHERE id = ?').get('JB-17').quantity, 2);
    } finally {
      db.close();
    }
  });
  await check('@tailwindcss/oxide-darwin-arm64', 'native-addon', () => {
    const scanner = new Scanner({ sources: [] });
    const candidates = scanner.scanFiles([
      { content: '<div class="grid p-4">Orders</div>', extension: 'html' },
    ]);
    assert(candidates.includes('grid'));
    assert(candidates.includes('p-4'));
  });
  return results;
}
