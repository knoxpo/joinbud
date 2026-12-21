import { decoratorsCli, decoratorsPreload, docsDir, root, standaloneExamples } from './program';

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
run(root, bun, 'run', 'build:packages');
run(docsDir, bun, 'scripts/generate.ts', ...(task === 'generate' ? [] : ['--check']));
if (task === 'generate') process.exit(0);
if (task === 'dev') run(docsDir, bun, '--bun', 'vite', ...process.argv.slice(3));
if (task === 'check') {
  // Examples use `@decorator` functions: type-check them as written, with the project's tsc.
  run(docsDir, bun, decoratorsCli, 'typecheck', '-p', 'tsconfig.json');
  run(docsDir, bun, 'test', 'scripts/coverage.test.ts');
  for (const path of standaloneExamples) run(docsDir, bun, '--preload', decoratorsPreload, path);
}
if (task !== 'dev') {
  run(docsDir, bun, '--bun', 'vite', 'build');
  run(docsDir, bun, 'scripts/check-assets.ts');
  run(docsDir, bun, 'scripts/static-routes.ts');
}
