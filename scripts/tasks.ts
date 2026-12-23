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
    // `joinbud gate serve` contains the console.
    run('bun', 'run', '--cwd', 'apps/gate-console', 'build');
    native();
    for (const app of ['baseline', 'ownership', 'invoice'])
      run('bun', 'run', '--cwd', `apps/${app}`, 'build');
  },
  typecheck() {
    packages();
    run('bun', 'run', 'tsc', '-p', 'tsconfig.json');
    run('bun', 'packages/decorators/dist/cli.js', 'typecheck', '-p', 'apps/docs/tsconfig.json');
    // Decorated functions are not valid TypeScript; the package's own command checks them.
    run(
      'bun',
      'packages/decorators/dist/cli.js',
      'typecheck',
      '-p',
      'apps/decorators/tsconfig.json',
    );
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
  // The compute crates are a workspace of their own (compute/). These run on the root
  // toolchain, so they need no WASM target.
  'test:compute'() {
    const manifest = ['--manifest-path', 'compute/Cargo.toml'];
    rust('fmt', ...manifest, '--all', '--', '--check');
    rust('clippy', ...manifest, '--all-targets', '--locked', '--', '-D', 'warnings');
    rust('test', ...manifest, '--locked');
  },
  test() {
    packages();
    native();
    rust('test', '--workspace', '--locked');
    tasks['test:compute']();
    run(
      'bun',
      'test',
      'packages',
      'apps/baseline',
      'apps/ownership',
      'apps/gate-console',
      'tests',
      'scripts',
    );
    // Delta adapters and examples in Chrome; DELTA_SKIP_BROWSER=1 skips them, loudly.
    run('bun', 'scripts/delta/browser-all.ts');
    run('bun', 'scripts/gate/browser.ts');
  },
  'test:streaming'() {
    run('bun', 'apps/streaming/test-host.mjs');
    run('node', 'apps/streaming/test-host.mjs');
    run('bun', 'run', '--cwd', 'apps/streaming', 'test:browser');
  },
  'examples:check'() {
    native();
    packages();
    run('bun', 'packages/decorators/dist/cli.js', 'typecheck', '-p', 'apps/docs/tsconfig.json');
    const files = [...new Bun.Glob('apps/docs/examples/*.{ts,tsx}').scanSync('.')].sort();
    if (files.length === 0) throw new Error('No runnable API examples');
    for (const file of files)
      run('bun', '--preload', './packages/decorators/dist/register.js', file);
    run('bun', 'apps/docs/scripts/teaching-check.ts');
  },
  'docs:check'() {
    native();
    rust('doc', '--locked', '--workspace', '--no-deps');
    rust('test', '--locked', '--workspace', '--doc');
    docs('check');
  },
  // Git pre-push hook (.githooks/pre-push): nonmutating format and lint, no tests or builds.
  prepush() {
    tasks['format:check']();
    biome('ci', '--error-on-warnings', '.');
    tasks.lint();
  },
  quality() {
    tasks.prepush();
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
  'bench:signals:compare'() {
    run('bun', 'run', '--cwd', 'packages/signals', 'build');
    run('bun', 'run', '--cwd', 'packages/delta', 'build');
    run('bun', 'benchmarks/signals-compare.ts');
  },
  // Fails when a joinbud/alien ratio exceeds benchmarks/signals-compare.budget.ts.
  'bench:signals:check'() {
    run('bun', 'run', '--cwd', 'packages/signals', 'build');
    run('bun', 'run', '--cwd', 'packages/delta', 'build');
    run('bun', 'benchmarks/signals-compare.ts', '--check');
  },
  // One process per library and engine; see benchmarks/delta/kernel.ts.
  'bench:delta'() {
    run('bun', 'run', '--cwd', 'packages/signals', 'build');
    run('bun', 'run', '--cwd', 'packages/delta', 'build');
    run('bun', 'benchmarks/delta/kernel.ts');
    run('bun', 'benchmarks/delta/aggregate.ts');
    run('bun', 'benchmarks/delta/tanstack.ts');
    run('bun', 'benchmarks/delta/memory.ts');
    run('bun', 'benchmarks/delta/startup.ts');
    run('bun', 'benchmarks/delta/size.ts');
  },
  'bench:gate'() {
    run('bun', 'run', '--cwd', 'packages/gate/core', 'build');
    run('bun', 'benchmarks/gate/evaluate.ts');
    run('bun', 'benchmarks/gate/contenders.ts');
    run('bun', 'benchmarks/gate/size.ts');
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
  // PH-04: editor-build.ts builds the Zed adapter and audits its isolated dependency graph;
  // this adds lint and the host-target launch-command test on the adapter's own toolchain file.
  'build:editor-adapters'() {
    run('bun', 'scripts/editor-build.ts', 'zed');
    for (const args of [
      ['clippy', '--locked', '--target', 'wasm32-wasip2', '--', '-D', 'warnings'],
      ['test', '--locked'],
    ]) {
      const result = Bun.spawnSync(['cargo', ...args], {
        cwd: 'editors/zed',
        stdout: 'inherit',
        stderr: 'inherit',
      });
      if (result.exitCode !== 0) process.exit(result.exitCode ?? 1);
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
