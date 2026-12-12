import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const localTools = resolve('.tools');
const environment = { ...process.env, RUSTDOCFLAGS: '-D warnings' };
if (existsSync(resolve(localTools, 'cargo/bin/cargo'))) {
  Object.assign(environment, {
    CARGO_HOME: resolve(localTools, 'cargo'),
    RUSTUP_HOME: resolve(localTools, 'rustup'),
    PATH: [resolve(localTools, 'cargo/bin'), process.env.PATH].join(
      process.platform === 'win32' ? ';' : ':',
    ),
  });
}

function run(...cmd: string[]) {
  const result = Bun.spawnSync(cmd, {
    env: environment,
    stdin: 'inherit',
    stdout: 'inherit',
    stderr: 'inherit',
  });
  if (result.exitCode !== 0) process.exit(result.exitCode ?? 1);
}
const rust = (...args: string[]) => run('cargo', ...args);
const signals = () => run('bun', 'run', '--cwd', 'packages/signals', 'build');
const native = () => rust('build', '--locked', '-p', 'joinbud-compiler');
const docs = (task: string) => run('bun', 'run', '--cwd', 'apps/docs', task);
const biome = (...args: string[]) => run('bun', 'run', 'biome', ...args);
const tasks: Record<string, () => void> = {
  build() {
    signals();
    native();
    run('bun', 'run', '--cwd', 'apps/baseline', 'build');
  },
  typecheck() {
    signals();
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
    native();
    rust('test', '--workspace', '--locked');
    run('bun', 'test', 'packages', 'apps/baseline', 'tests');
  },
  'examples:check'() {
    native();
    signals();
    run('bun', 'run', 'tsc', '-p', 'apps/docs/tsconfig.json');
    const files = [...new Bun.Glob('apps/docs/examples/*.{ts,tsx}').scanSync('.')].sort();
    if (files.length === 0) throw new Error('No runnable API examples');
    for (const file of files) run('bun', file);
  },
  quality() {
    tasks['format:check']();
    tasks.lint();
    tasks.typecheck();
    tasks.test();
    tasks['examples:check']();
    rust('doc', '--locked', '--workspace', '--no-deps');
    docs('check');
  },
  'verify:phase'() {
    tasks.build();
    run('bun', 'run', 'analyze');
  },
};
const task = process.argv[2];
if (!Object.hasOwn(tasks, task)) throw new Error('Unknown workspace task: ' + task);
tasks[task]();
