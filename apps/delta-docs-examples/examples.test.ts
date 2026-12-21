import { expect, test } from 'bun:test';

// Each example asserts its own results with node:assert; importing it runs it.
for (const name of ['quick-start', 'collections', 'transactions', 'migration'])
  test(`docs/delta example: ${name}`, async () => {
    await import(`./${name}.ts`);
    expect(true).toBe(true);
  });
