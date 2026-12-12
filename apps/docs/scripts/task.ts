import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { docsDir, examplePaths, root } from './program';

function run(cwd: string, ...cmd: string[]) {
  const result = Bun.spawnSync(cmd, {
    cwd,
    stdin: 'inherit',
    stdout: 'inherit',
    stderr: 'inherit',
  });
  if (result.exitCode !== 0) process.exit(result.exitCode ?? 1);
}
const bun = process.execPath;
const task = process.argv[2];
if (!['dev', 'generate', 'check', 'build'].includes(task)) throw new Error('Unknown docs task');
for (const dir of readdirSync(join(root, 'packages'), { withFileTypes: true })) {
  if (!dir.isDirectory()) continue;
  const cwd = join(root, 'packages', dir.name);
  const pkg = await Bun.file(join(cwd, 'package.json')).json();
  if (pkg.exports && pkg.scripts?.build) run(cwd, bun, 'run', 'build');
}
run(docsDir, bun, 'scripts/generate.ts', ...(task === 'generate' ? [] : ['--check']));
if (task === 'generate') process.exit(0);
if (task === 'dev') run(docsDir, bun, '--bun', 'vite', ...process.argv.slice(3));
if (task === 'check') {
  run(docsDir, bun, 'run', 'tsc', '-p', 'tsconfig.json');
  run(docsDir, bun, 'test', 'scripts/coverage.test.ts');
  for (const path of examplePaths) run(docsDir, bun, path);
}
if (task !== 'dev') {
  run(docsDir, bun, '--bun', 'vite', 'build');
  run(docsDir, bun, 'scripts/check-assets.ts');
}
