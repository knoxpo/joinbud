import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { bundle } from '../../packages/native/dist/bundle.js';
import { compileFunction, maxInput } from '../../packages/native/dist/compile.js';

test('the generated Rust agrees with JavaScript and changes after a TypeScript edit', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'joinbud-calculation-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const [index, expression] of ['quantity * price', 'quantity * price + 100'].entries()) {
    const filename = `subtotal-${index}.ts`;
    const text = `export function subtotal(quantity: number, price: number): number {
  return ${expression};
}`;
    const { rust, sourceMap } = compileFunction(filename, text);
    assert.deepEqual(sourceMap.start, { line: 2, column: 10 });
    assert.equal(sourceMap.source, filename);
    const source = join(dir, filename);
    const calculator = join(dir, 'calculator');
    const generated = join(dir, 'generated.rs');
    await writeFile(source, text);
    await writeFile(generated, rust);
    const rustc = spawnSync('rustc', ['--edition=2024', generated, '-o', calculator], {
      encoding: 'utf8',
    });
    assert.equal(rustc.status, 0, rustc.stderr);
    const { subtotal } = await import(pathToFileURL(source).href);

    for (const args of [
      [0, 1250],
      [1, 1250],
      [2, 1250],
      [maxInput, maxInput],
    ]) {
      const result = spawnSync(calculator, args.map(String), { encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
      assert.equal(Number(result.stdout), subtotal(...args));
    }
    for (const args of [['-1', '0'], ['0.1', '1'], [String(maxInput + 1), '1'], ['1']]) {
      assert.notEqual(spawnSync(calculator, args).status, 0, `accepted ${args}`);
    }
  }
});

test('unsafe integer expressions are rejected at their TypeScript location', () => {
  assert.throws(
    () =>
      compileFunction('total.ts', 'export function total(a: number): number { return a * a * a; }'),
    /total\.ts:1:\d+ .*safe integer range/,
  );
});

test('an unsupported Node import includes its original span and the app import chain', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'joinbud-node-import-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const entry = join(dir, 'App.ts');
  const native = join(dir, 'subtotal.ts');
  await Promise.all([
    writeFile(
      entry,
      'import { format } from "./format"; export default function App() { return format(); }',
    ),
    writeFile(
      join(dir, 'format.ts'),
      'import { subtotal } from "./subtotal"; export function format() { return subtotal(1); }',
    ),
    writeFile(
      native,
      'import { readFileSync } from "node:fs";\nexport function subtotal(a: number): number { return a; }',
    ),
  ]);
  await assert.rejects(
    bundle(dir, entry, native),
    /subtotal\.ts:1:1 Native function cannot import .*node:fs.*\nImport chain: App\.ts -> format\.ts -> subtotal\.ts/,
  );
});
