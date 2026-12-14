/** Verify archived evidence byte-for-byte before accepting locally generated benchmark output. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const root = resolve(import.meta.dir, '..');
const records = JSON.parse(
  await readFile(resolve(import.meta.dir, 'checksums.json'), 'utf8'),
) as Record<string, string>;
const paths = [...new Bun.Glob('benchmarks/**/*.json').scanSync({ cwd: root })]
  .filter((path) => path !== 'benchmarks/checksums.json')
  .sort();
assert.deepEqual(
  paths,
  Object.keys(records).sort(),
  'Register each archived JSON dataset in benchmarks/checksums.json',
);
for (const path of paths) {
  const bytes = await readFile(resolve(root, path));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), records[path], path);
  const parsed = JSON.parse(bytes.toString());
  assert(parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0, path);
}
console.log(`Verified ${paths.length} archived benchmark datasets.`);
