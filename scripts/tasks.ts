import { readFileSync } from 'node:fs';
import { nativeEnvironment } from './native-env';

function run(...cmd: string[]) {
  const result = Bun.spawnSync(cmd, {
    env: nativeEnvironment,
    stdin: 'inherit',
    stdout: 'inherit',
    stderr: 'inherit',
  });
  if (result.exitCode !== 0) process.exit(result.exitCode ?? 1);
}
const rust = (...args: string[]) => run('cargo', ...args);
function packages() {
  for (const manifest of new Bun.Glob('packages/*/package.json').scanSync('.')) {
    const cwd = manifest.slice(0, -'/package.json'.length);
    const pkg = JSON.parse(readFileSync(manifest, 'utf8'));
    if (pkg.scripts?.build) run('bun', 'run', '--cwd', cwd, 'build');
  }
}
const native = () => rust('build', '--locked', '-p', 'joinbud-compiler');
const docs = (task: string) => run('bun', 'run', '--cwd', 'apps/docs', task);
const biome = (...args: string[]) => run('bun', 'run', 'biome', ...args);
const tasks: Record<string, () => void> = {
  build() {
    packages();
    native();
    run('bun', 'run', '--cwd', 'apps/baseline', 'build');
  },
  typecheck() {
    packages();
    run('bun', 'run', 'tsc', '-p', 'tsconfig.json');
    run('bun', 'run', 'tsc', '-p', 'apps/docs/tsconfig.json');
  },
  lint() {
    biome('lint', '--error-on-warnings', '.');
    rust('clippy', '--workspace', '--all-targets', '--locked', '--', '-D', 'warnings');
  },
  format() {
    biome('format', '--write', '.');
    rust('fmt', '--all');
  },
  'format:check'() {
    biome('format', '--error-on-warnings', '.');
    rust('fmt', '--all', '--', '--check');
  },
  test() {
    packages();
    native();
    rust('test', '--workspace', '--locked');
    run('bun', 'test', 'packages', 'apps/baseline', 'tests');
  },
  'examples:check'() {
    native();
    packages();
    run('bun', 'run', 'tsc', '-p', 'apps/docs/tsconfig.json');
    const files = [...new Bun.Glob('apps/docs/examples/*.{ts,tsx}').scanSync('.')].sort();
    if (files.length === 0) throw new Error('No runnable API examples');
    for (const file of files) run('bun', file);
  },
  'docs:check'() {
    native();
    rust('doc', '--locked', '--workspace', '--no-deps');
    rust('test', '--locked', '--workspace', '--doc');
    docs('check');
  },
  quality() {
    tasks['format:check']();
    biome('ci', '--error-on-warnings', '.');
    tasks.lint();
    tasks.typecheck();
    tasks.test();
    tasks['examples:check']();
    tasks['docs:check']();
  },
  'bench:signals'() {
    run('bun', 'run', '--cwd', 'packages/signals', 'build');
    run('bun', 'benchmarks/signals.ts');
  },
  'verify:phase'() {
    tasks.build();
    run('bun', 'run', 'analyze');
  },
};
const task = process.argv[2];
if (!Object.hasOwn(tasks, task)) throw new Error(`Unknown workspace task: ${task}`);
tasks[task]();
