// Browser checks of the feature adapters. Part of `bun run test`, after the Delta checks, which
// also verify that Chrome is there and explain what to do when it is not.
if (process.env.DELTA_SKIP_BROWSER === '1') {
  console.warn('Feature browser checks SKIPPED (DELTA_SKIP_BROWSER=1)');
  process.exit(0);
}
const run = (cwd: string, ...command: string[]) => {
  const { exitCode } = Bun.spawnSync(command, { cwd, stdout: 'inherit', stderr: 'inherit' });
  if (exitCode === 0) return;
  console.error(`failed: ${command.join(' ')} in ${cwd}`);
  process.exit(exitCode ?? 1);
};
const adapters = ['react', 'angular', 'vue', 'svelte'].map((name) => `packages/features-${name}`);
// Built last, because its fixture uses the React adapter.
adapters.push('packages/features-admin');
for (const cwd of ['packages/features', 'packages/features-server', ...adapters])
  run(cwd, 'bun', 'run', 'build');
for (const cwd of adapters) run(cwd, 'bun', 'run', 'test:browser');
