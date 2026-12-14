import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { cpus, release, totalmem } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { nativeEnvironment } from '../../scripts/native-env';

const root = resolve(import.meta.dir, '../..'),
  smoke = process.argv.includes('--smoke'),
  rounds = smoke ? 1 : 30;
assert.equal(process.env.NODE_ENV, 'production');
function run(...args: string[]) {
  const proc = Bun.spawnSync(args, { cwd: root, env: nativeEnvironment });
  if (proc.exitCode) throw new Error(proc.stderr.toString());
  return proc.stdout.toString().trim();
}
function hash(content: Uint8Array | string) {
  return createHash('sha256').update(content).digest('hex');
}
const inputs = [
  'benchmarks/runtime/run.ts',
  'scripts/native-env.ts',
  'rust-toolchain.toml',
  'apps/ownership/deep-bench.tsx',
  'apps/invoice/array-bench.ts',
  'apps/ownership/package.json',
  'apps/compiled-routes/perf/compiled.tsx',
  'apps/compiled-routes/perf/leaf-view.tsx',
  'apps/compiled-routes/perf.config.mts',
  'apps/compiled-routes/perf.html',
  'apps/compiled-routes/package.json',
  'apps/invoice/package.json',
  'apps/streaming/package.json',
  'tsconfig.json',
  'package.json',
  'bun.lock',
  'Cargo.lock',
];
for (const name of (await readdir(join(root, 'apps/streaming/extra'))).sort())
  if (/\.(ts|tsx|html)$/.test(name)) inputs.push(`apps/streaming/extra/${name}`);
const participants = ['signals', 'di', 'react', 'forms', 'ssr', 'compiler', 'vite'];
inputs.push(
  'Cargo.toml',
  'crates/joinbud-compiler/Cargo.toml',
  'crates/joinbud-analysis/Cargo.toml',
  ...run('git', 'ls-files', 'crates/joinbud-compiler/src', 'crates/joinbud-analysis/src').split(
    '\n',
  ),
);
for (const pkg of participants) {
  inputs.push(`packages/${pkg}/package.json`, `packages/${pkg}/tsconfig.build.json`);
  for (const name of (await readdir(join(root, 'packages', pkg, 'src'))).sort())
    if (/\.(ts|tsx)$/.test(name) && !name.includes('.test.'))
      inputs.push(`packages/${pkg}/src/${name}`);
}
async function fingerprints(paths: string[]) {
  return Object.fromEntries(
    await Promise.all(paths.map(async (path) => [path, hash(await readFile(join(root, path)))])),
  );
}
const head = run('git', 'rev-parse', 'HEAD'),
  dirty = run('git', 'status', '--porcelain=v1', '--untracked-files=all', '--', ...inputs);
if (!smoke) assert.equal(dirty, '', 'Commit benchmark inputs before measurement');
const source = await fingerprints(inputs);
run('cargo', 'build', '--locked', '-p', 'joinbud-compiler');
for (const name of participants) run(process.execPath, 'run', '--cwd', `packages/${name}`, 'build');
run(
  process.execPath,
  'run',
  '--cwd',
  'apps/compiled-routes',
  '--bun',
  'vite',
  'build',
  '--config',
  'perf.config.mts',
);
const { arrayControl, arrayTrace } = await import('../../apps/invoice/array-bench'),
  { renderFixture } = await import('../../apps/streaming/extra/server');
const assets = [
  'apps/compiled-routes/dist/perf/perf.html',
  'apps/compiled-routes/dist/perf/client.js',
  'apps/compiled-routes/dist/perf/joinbud/compiler-report.json',
  'target/debug/joinbud-compiler',
];
for (const pkg of participants)
  for (const name of (await readdir(join(root, 'packages', pkg, 'dist'))).sort())
    if (name.endsWith('.js')) assets.push(`packages/${pkg}/dist/${name}`);
const emitted = await fingerprints(assets);
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === '/hyd') return renderFixture(url);
    if (url.pathname === '/') return new Response(Bun.file(join(root, assets[0])));
    if (url.pathname === '/client.js') return new Response(Bun.file(join(root, assets[1])));
    return new Response(null, { status: 404 });
  },
});
const browser = await chromium.launch({
    channel: process.env.CHROME_PATH ? undefined : 'chrome',
    executablePath: process.env.CHROME_PATH,
  }),
  chrome = browser.version();
interface Sample {
  kind: string;
  round: number;
  variant: string;
  temperature: string;
  output: string;
  times: Record<string, number>;
}
const samples: Sample[] = [],
  outputs = new Map<string, string>();
function keep(
  kind: string,
  round: number,
  variant: string,
  temperature: string,
  result: { output: string },
) {
  const { output, ...times } = result,
    digest = hash(output);
  const expected = outputs.get(kind);
  if (expected) assert.equal(digest, expected);
  else outputs.set(kind, digest);
  samples.push({
    kind,
    round,
    variant,
    temperature,
    output: digest,
    times: times as Record<string, number>,
  });
}
try {
  for (let round = 0; round < rounds; round++) {
    const order = ['B0', 'B1', 'J1-E', 'J1-C'] as const;
    for (let n = 0; n < order.length; n++) {
      const variant = order[(n + round) % order.length],
        context = await browser.newContext(),
        page = await context.newPage(),
        errors: string[] = [];
      page.on('pageerror', (err) => errors.push(err.message));
      try {
        await page.goto(server.url.href);
        for (const temp of ['cold', 'warm'])
          keep(
            'B-REACT',
            round + 1,
            variant,
            temp,
            await page.evaluate((v) => window.runDeep(v), variant),
          );
        if (variant === 'B1' || variant === 'J1-E')
          for (const temp of ['cold', 'warm']) {
            await page.goto(
              `${server.url.origin}/hyd?variant=${variant === 'B1' ? 'react' : 'joinbud'}&g=${round}-${temp}`,
            );
            const result = await page.evaluate(() =>
              Promise.race([
                window.runHydration(),
                new Promise<never>((_, reject) =>
                  setTimeout(() => reject(new Error('Hydration timeout')), 5000),
                ),
              ]),
            );
            keep('B-HYD', round + 1, variant, temp, result);
          }
        assert.deepEqual(errors, []);
      } finally {
        await context.close();
      }
    }
    for (const variant of round % 2 ? ['J1-E', 'control'] : ['control', 'J1-E'])
      for (const temp of ['cold', 'warm'])
        keep(
          'B-ARRAY',
          round + 1,
          variant,
          temp,
          await (variant === 'control' ? arrayControl() : arrayTrace()),
        );
    if ((round + 1) % 5 === 0) console.log('Verified runtime round', round + 1, 'of', rounds);
  }
} finally {
  await browser.close();
  await server.stop(true);
}
assert.deepEqual(await fingerprints(inputs), source);
assert.deepEqual(await fingerprints(assets), emitted);
const endingHead = run('git', 'rev-parse', 'HEAD');
if (!smoke) assert.equal(run('git', 'diff', '--name-only', head, endingHead, '--', ...inputs), '');
const summaries = [];
for (const key of new Set(samples.map((s) => [s.kind, s.variant, s.temperature].join('/')))) {
  const rows = samples.filter((s) => [s.kind, s.variant, s.temperature].join('/') === key);
  assert.equal(rows.length, rounds);
  const metrics = Object.fromEntries(
    Object.keys(rows[0].times).map((name) => {
      const sorted = rows.map((r) => r.times[name]).sort((a, b) => a - b);
      function pct(p: number) {
        const i = (sorted.length - 1) * p,
          lo = Math.floor(i);
        return sorted[lo] + (sorted[Math.ceil(i)] - sorted[lo]) * (i - lo);
      }
      return [name, { median: pct(0.5), q1: pct(0.25), q3: pct(0.75), p95: pct(0.95) }];
    }),
  );
  summaries.push({ key, metrics });
}
const scenario = {
  rounds,
  seed: 0,
  react:
    'Ten paths with 99 stable-prop intermediate components and one leaf each. Sixteen leaf clicks and eight parent clicks via React flushSync. Check all DOM values and exact intermediate/leaf render counts.',
  array:
    'One thousand keyed rows. Mark row 731 touched/dirty, begin async validation, move it first, add one, remove one, reconcile reverse order. Reject stale error, validate revision and check identities/flags/sum.',
  hydration:
    'Two pre-rendered Suspense boundaries. Edit first before late commit. Check initial reads, original late DOM node identity, live updates, pending count and errors.',
  cache:
    'B-REACT first mount and repeated mount in one fresh browser realm per variant/round. B-HYD two navigations in the same context with HTTP cache available after the tree bench; both rehydrate a fresh document. B-ARRAY first and second allocation in same warm Bun process. No OS cache reset.',
};
const report = {
  schemaVersion: 1,
  scenario,
  scenarioSha256: hash(JSON.stringify(scenario)),
  outputs: Object.fromEntries(outputs),
  head,
  endingHead,
  dirty,
  source,
  emitted,
  env: {
    recordedAt: new Date().toISOString(),
    cpu: cpus()[0]?.model,
    ram: totalmem(),
    os: process.platform,
    release: release(),
    arch: process.arch,
    power:
      process.platform === 'darwin' ? run('/usr/bin/pmset', '-g', 'batt').split('\n')[0] : null,
    bun: Bun.version,
    chrome,
    react: JSON.parse(
      await readFile(join(root, 'apps/ownership/node_modules/react/package.json'), 'utf8'),
    ).version,
    vite: JSON.parse(
      await readFile(join(root, 'apps/streaming/node_modules/vite/package.json'), 'utf8'),
    ).version,
    build:
      'Vite production, NODE_ENV=production, installed Chrome in headless mode; performance.now() wall milliseconds',
  },
  summaries,
  samples,
};
await mkdir(join(root, 'test-results'), { recursive: true });
await writeFile(
  join(root, 'test-results', `runtime${smoke ? '-smoke' : ''}.json`),
  `${JSON.stringify(report, null, 2)}\n`,
);
console.log('Verified', samples.length, 'runtime traces');
