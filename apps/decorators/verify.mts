// bun apps/decorators/verify.mts — build the decorated fixture with Vite and with Bun, run both
// outputs, and type-check the authored sources with the project's own tsc.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { joinbud } from '@joinbud/bun';
import { build } from 'vite';

const root = import.meta.dirname;
const expected = {
  user: 'Row 1',
  reads: 1,
  now: 1_700_000_000_000,
  cachedSame: true,
  path: '/users/:id',
  decorators: ['path', 'cache'],
};
const run = (file: string) => {
  const out = Bun.spawnSync(['bun', file], { stderr: 'inherit' });
  assert.equal(out.exitCode, 0, `${file} failed`);
  return JSON.parse(out.stdout.toString());
};

await build({ configFile: join(root, 'vite.config.mts'), logLevel: 'warn' });
assert.deepEqual(run(join(root, 'dist/vite/main.js')), expected);
console.log('Vite build runs');

const bun = await Bun.build({
  entrypoints: [join(root, 'src/main.ts')],
  outdir: join(root, 'dist/bun'),
  target: 'bun',
  plugins: [joinbud({ root, decorators: true })],
});
assert(bun.success, bun.logs.join('\n'));
assert.deepEqual(run(join(root, 'dist/bun/main.js')), expected);
console.log('Bun.build output runs');

const check = Bun.spawnSync(
  [
    'bun',
    join(root, '../../packages/decorators/dist/cli.js'),
    'typecheck',
    '-p',
    join(root, 'tsconfig.json'),
  ],
  { cwd: root, stdout: 'pipe', stderr: 'pipe' },
);
assert.equal(check.exitCode, 0, check.stdout.toString() + check.stderr.toString());
console.log('joinbud-decorators typecheck passes');
