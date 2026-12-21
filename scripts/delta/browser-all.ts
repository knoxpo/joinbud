// Every Delta browser check, in one command: the four adapter fixtures and the example apps.
// Part of `bun run test`. Needs Chrome (or CHROME_PATH). Set DELTA_SKIP_BROWSER=1 to skip on a
// machine without one; the skip is printed, never silent.
import { chromium } from 'playwright-core';

if (process.env.DELTA_SKIP_BROWSER === '1') {
  console.warn('Delta browser checks SKIPPED (DELTA_SKIP_BROWSER=1)');
  process.exit(0);
}
try {
  const probe = await chromium.launch({
    headless: true,
    channel: process.env.CHROME_PATH ? undefined : 'chrome',
    executablePath: process.env.CHROME_PATH,
  });
  await probe.close();
} catch (error) {
  console.error(
    'Delta browser checks need Chrome: install it, set CHROME_PATH, or set DELTA_SKIP_BROWSER=1.',
  );
  console.error(error);
  process.exit(1);
}
const run = (cwd: string, ...command: string[]) => {
  const result = Bun.spawnSync(command, { cwd, stdout: 'inherit', stderr: 'inherit' });
  if (result.exitCode !== 0) {
    console.error(`failed: ${command.join(' ')} in ${cwd}`);
    process.exit(result.exitCode ?? 1);
  }
};
for (const pkg of ['delta', 'delta-react', 'delta-angular', 'delta-preact', 'delta-vue'])
  run(`packages/${pkg}`, 'bun', 'run', 'build');
for (const pkg of ['delta-react', 'delta-angular', 'delta-preact', 'delta-vue'])
  run(`packages/${pkg}`, 'bun', 'fixture/run.ts');
run('.', 'bun', 'scripts/delta/examples.ts');
