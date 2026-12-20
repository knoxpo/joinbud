import assert from 'node:assert/strict';
import Decimal from 'decimal.js';
import { groupBy } from 'lodash-es';
import { z } from 'zod';
import { runBuiltinProbes } from './builtin-probes.mjs';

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
  await runBuiltinProbes(check);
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
