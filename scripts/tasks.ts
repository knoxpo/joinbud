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
const packages = () => run('bun', 'run', 'build:packages');
const native = () => rust('build', '--workspace', '--locked');
const docs = (task: string) => run('bun', 'run', '--cwd', 'apps/docs', task);
const biome = (...args: string[]) => run('bun', 'run', 'biome', ...args);
// Every app that declares joinbud.routes.json owns a generated contract.
function routes(action: 'generate' | 'check') {
  native();
  for (const config of new Bun.Glob('{apps,packages}/*/joinbud.routes.json').scanSync('.')) {
    const app = config.slice(0, -'/joinbud.routes.json'.length);
    const result = Bun.spawnSync([`${process.cwd()}/target/debug/joinbud`, 'routes', action], {
      cwd: app,
      env: nativeEnvironment,
      stdout: 'inherit',
      stderr: 'inherit',
    });
    if (result.exitCode !== 0) {
      console.error(`routes ${action} failed in ${app}`);
      process.exit(result.exitCode ?? 1);
    }
  }
}
const tasks: Record<string, () => void> = {
  build() {
    packages();
    native();
    for (const app of ['baseline', 'ownership', 'invoice'])
      run('bun', 'run', '--cwd', `apps/${app}`, 'build');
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
    run('bun', 'test', 'packages', 'apps/baseline', 'apps/ownership', 'tests');
  },
  'test:streaming'() {
    run('bun', 'apps/streaming/test-host.mjs');
    run('node', 'apps/streaming/test-host.mjs');
    run('bun', 'run', '--cwd', 'apps/streaming', 'test:browser');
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
    run('bun', 'benchmarks/records.ts');
    tasks['examples:check']();
    tasks['docs:check']();
  },
  'bench:signals'() {
    run('bun', 'run', '--cwd', 'packages/signals', 'build');
    run('bun', 'benchmarks/signals.ts');
  },
  'routes:generate'() {
    routes('generate');
  },
  'routes:check'() {
    routes('check');
  },
  'test:lsp'() {
    rust('test', '--locked', '-p', 'joinbud-cli');
  },
  // PH-04: build the Zed host adapter on its own toolchain file, then prove its dependency graph
  // holds no Joinbud analysis, compiler or CLI crate. The root workspace never needs WASM.
  'build:editor-adapters'() {
    // cwd selects editors/zed/rust-toolchain.toml, the only toolchain file naming wasm32-wasip2.
    const zed = (command: string, ...args: string[]) => {
      const result = Bun.spawnSync(['cargo', command, '--locked', ...args], {
        cwd: 'editors/zed',
        stdout: 'inherit',
        stderr: 'inherit',
      });
      if (result.exitCode !== 0) process.exit(result.exitCode ?? 1);
    };
    zed('build', '--release', '--target', 'wasm32-wasip2');
    zed('clippy', '--target', 'wasm32-wasip2', '--', '-D', 'warnings');
    // The launch-command unit test calls no WASM import, so it runs on the host target.
    zed('test');
    const tree = Bun.spawnSync(
      ['cargo', 'tree', '--locked', '--target', 'all', '-e', 'normal,build', '--prefix', 'none'],
      {
        cwd: 'editors/zed',
      },
    );
    const leaked = tree.stdout
      .toString()
      .split('\n')
      .filter((line) => /\bjoinbud-(analysis|compiler|cli)\b/.test(line));
    if (tree.exitCode !== 0 || leaked.length) {
      console.error(leaked.join('\n') || tree.stderr.toString());
      process.exit(1);
    }
  },
  'test:editors'() {
    tasks['test:lsp']();
    tasks['build:editor-adapters']();
    run('bun', 'scripts/vscode-test.ts');
  },
  'verify:phase'() {
    tasks.build();
    run('bun', 'run', 'analyze');
  },
};
const task = process.argv[2];
if (!Object.hasOwn(tasks, task)) throw new Error(`Unknown workspace task: ${task}`);
tasks[task]();
