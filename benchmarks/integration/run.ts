import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { cpus, release, totalmem } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { chromium } from 'playwright-core';

const root = resolve(import.meta.dir, '../..');
const args = process.argv.slice(2);
assert(args.length === 0 || (args.length === 1 && args[0] === '--smoke'), 'Unsupported argument');
assert.equal(
  process.env.NODE_ENV,
  'production',
  'Set NODE_ENV=production for matched React builds',
);
const smoke = args.includes('--smoke'),
  rounds = smoke ? 1 : 30;
function hash(value: Uint8Array | string) {
  return createHash('sha256').update(value).digest('hex');
}
function run(...args: string[]) {
  const cmd = Bun.spawnSync(args, { cwd: root });
  if (cmd.exitCode !== 0) throw new Error(cmd.stderr.toString());
  return cmd.stdout.toString().trim();
}
async function files(dir: string): Promise<string[]> {
  const list: string[] = [];
  for (const entry of (await readdir(join(root, dir), { withFileTypes: true })).sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    if (['node_modules', 'dist'].includes(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) list.push(...(await files(path)));
    else if (!entry.name.includes('.test.')) list.push(path);
  }
  return list;
}
const participants = ['signals', 'di', 'react', 'forms', 'router', 'ssr'];
const inputs = [
  'package.json',
  'bun.lock',
  'Cargo.lock',
  'tsconfig.json',
  'benchmarks/integration/run.ts',
  'apps/streaming/bench.tsx',
  'apps/streaming/package.json',
  'apps/invoice/package.json',
  ...(await files('apps/invoice/bench')),
];
for (const name of participants)
  inputs.push(
    `packages/${name}/package.json`,
    `packages/${name}/tsconfig.build.json`,
    ...(await files(`packages/${name}/src`)),
  );
async function fingerprints(paths: string[]) {
  return Object.fromEntries(
    await Promise.all(paths.map(async (path) => [path, hash(await readFile(join(root, path)))])),
  );
}
const head = run('git', 'rev-parse', 'HEAD'),
  dirty = run('git', 'status', '--porcelain=v1', '--untracked-files=all', '--', ...inputs);
if (!smoke)
  assert.equal(dirty, '', 'Commit benchmark inputs before recording comparative evidence');
const source = await fingerprints(inputs);
for (const name of participants) run(process.execPath, 'run', '--cwd', `packages/${name}`, 'build');
const { measureServer } = await import('../../apps/streaming/bench');
run(
  process.execPath,
  'run',
  '--cwd',
  'apps/invoice',
  '--bun',
  'vite',
  'build',
  '--config',
  'bench/vite.config.ts',
);
const builtDir = 'apps/invoice/bench/dist',
  built = await files(builtDir);
for (const name of participants)
  for (const asset of await readdir(join(root, 'packages', name, 'dist')))
    if (asset.endsWith('.js')) built.push(`packages/${name}/dist/${asset}`);
const artifacts = await fingerprints(built);
const staticFiles = new Map(
  built.filter((f) => f.startsWith(builtDir)).map((path) => [`/${relative(builtDir, path)}`, path]),
);
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  fetch(req) {
    let path = new URL(req.url).pathname;
    if (path === '/') path = '/index.html';
    const file = staticFiles.get(path);
    return file ? new Response(Bun.file(join(root, file))) : new Response(null, { status: 404 });
  },
});
const browser = await chromium.launch({
  channel: process.env.CHROME_PATH ? undefined : 'chrome',
  executablePath: process.env.CHROME_PATH,
});
type Variant = 'react' | 'joinbud';
interface BrowserTiming {
  mountMs: number;
  traceMs: number;
  releaseMs: number;
  output: string;
}
interface BrowserSample extends BrowserTiming {
  kind: string;
  size: number;
  round: number;
  variant: Variant;
  temperature: string;
}
interface ServerSample extends Awaited<ReturnType<typeof measureServer>> {
  concurrency: number;
  round: number;
  variant: Variant;
}
const samples: BrowserSample[] = [],
  serverSamples: ServerSample[] = [],
  browserVersion = browser.version();
const workload = [
  { kind: 'route', size: 32 },
  { kind: 'form', size: 10 },
  { kind: 'form', size: 100 },
  { kind: 'form', size: 1000 },
] as const;
try {
  for (let round = 0; round < rounds; round++) {
    for (let k = 0; k < workload.length; k++) {
      const { kind, size } = workload[(k + round) % workload.length],
        order: Variant[] = (round + k) % 2 ? ['joinbud', 'react'] : ['react', 'joinbud'];
      let expected: string | undefined;
      for (const variant of order) {
        const context = await browser.newContext(),
          page = await context.newPage(),
          errors: string[] = [];
        page.on('pageerror', (e) => errors.push(e.message));
        try {
          await page.goto(server.url.href);
          for (const temperature of ['cold', 'warm']) {
            const delta = await page.evaluate(
              async ({ kind, size, variant }) => window.runIntegrated(kind, variant, size),
              { kind, size, variant },
            );
            const output = hash(delta.output);
            expected ??= output;
            assert.equal(expected, output, `React and Joinbud DOM or data differ: ${kind}`);
            samples.push({ kind, size, round: round + 1, variant, temperature, ...delta, output });
          }
          assert.deepEqual(errors, []);
        } finally {
          await context.close();
        }
      }
    }
    for (const concurrency of [1, 10, 100]) {
      const variants: Variant[] = round % 2 ? ['joinbud', 'react'] : ['react', 'joinbud'];
      let expected: string | undefined;
      for (const variant of variants) {
        const result = await measureServer(variant, concurrency);
        expected ??= result.cold.output;
        assert.equal(result.cold.output, expected);
        assert.equal(result.warm.output, expected);
        serverSamples.push({ round: round + 1, variant, concurrency, ...result });
      }
    }
    if ((round + 1) % 5 === 0) console.log('Completed paired round', round + 1, 'of', rounds);
  }
} finally {
  await browser.close();
  await server.stop(true);
}
assert.deepEqual(await fingerprints(inputs), source);
assert.deepEqual(await fingerprints(built), artifacts);
const finishingHead = run('git', 'rev-parse', 'HEAD');
if (!smoke)
  assert.equal(
    run('git', 'diff', '--name-only', head, finishingHead, '--', ...inputs),
    '',
    'Committed benchmark inputs changed during run',
  );
function spread(values: number[]) {
  const sorted = values.toSorted((a, b) => a - b);
  const at = (p: number) => {
    const n = (sorted.length - 1) * p,
      lo = Math.floor(n);
    return sorted[lo] + (sorted[Math.ceil(n)] - sorted[lo]) * (n - lo);
  };
  return { n: values.length, median: at(0.5), q1: at(0.25), q3: at(0.75), p95: at(0.95) };
}
const summaries = [];
for (const variant of ['react', 'joinbud'])
  for (const temperature of ['cold', 'warm'] as const) {
    for (const { kind, size } of workload) {
      const group = samples.filter(
        (s) =>
          s.variant === variant &&
          s.temperature === temperature &&
          s.kind === kind &&
          s.size === size,
      );
      assert.equal(group.length, rounds);
      summaries.push({
        kind,
        size,
        variant,
        temperature,
        mountMs: spread(group.map((s) => s.mountMs)),
        traceMs: spread(group.map((s) => s.traceMs)),
        releaseMs: spread(group.map((s) => s.releaseMs)),
      });
    }
    for (const concurrency of [1, 10, 100]) {
      const group = serverSamples.filter(
        (s) => s.variant === variant && s.concurrency === concurrency,
      );
      assert.equal(group.length, rounds);
      summaries.push({
        kind: 'ssr',
        concurrency,
        variant,
        temperature,
        batchMs: spread(group.map((s) => s[temperature].batchMs)),
      });
    }
  }
for (const variant of ['react', 'joinbud']) {
  const values = serverSamples
    .filter((row) => row.variant === variant && row.concurrency === 1)
    .map((row) => row.cancelToCleanupMs);
  const valid = values.filter((n): n is number => typeof n === 'number');
  assert.equal(valid.length, rounds);
  summaries.push({ kind: 'ssr-abort', variant, cancelToCleanupMs: spread(valid) });
}
const scenario = {
  version: 1,
  rounds,
  seed: 0,
  browserWork: workload,
  serverConcurrency: [1, 10, 100],
  backendLatencyMs: 2,
  order:
    'Rotate scenario order and alternate variant order by round. Each has one first and one repeat.',
  browserCache:
    'Fresh browser context/page for each variant and scenario. First mount vs second mount after disposal in same page, with assets already loaded. OS cache retained.',
  serverCache:
    'Fresh loopback listener and port per variant/pair. First request batch vs second batch with eligible HTTP connection reuse. Each individual request has a fresh owner. Runtime and OS remain warm.',
  flags:
    'production Vite client, production React/React DOM on Bun, default Chrome headless, one benchmark process',
  timer:
    'performance.now() milliseconds; browser event-to-checked-DOM and server wall times; no device input or paint timing',
  comparison:
    'React selective subscriber control and explicit Joinbud, same form values, validators, DOM and guard outcomes. No compiler-sugar timings.',
};
const report = {
  schemaVersion: 1,
  scenario,
  scenarioSha256: hash(JSON.stringify(scenario)),
  outputSha256: hash(
    JSON.stringify(
      [
        ...new Set([...samples.map((s) => s.output), ...serverSamples.map((s) => s.warm.output)]),
      ].sort(),
    ),
  ),
  source: {
    head,
    finishingHead,
    tags: run('git', 'tag', '--points-at', head),
    dirty,
    inputs: source,
    built: artifacts,
  },
  environment: {
    recordedAt: new Date().toISOString(),
    platform: process.platform,
    release: release(),
    arch: process.arch,
    cpu: cpus()[0]?.model,
    ram: totalmem(),
    bun: Bun.version,
    chrome: browserVersion,
    react: JSON.parse(
      await readFile(join(root, 'apps/invoice/node_modules/react/package.json'), 'utf8'),
    ).version,
    reactDom: JSON.parse(
      await readFile(join(root, 'apps/invoice/node_modules/react-dom/package.json'), 'utf8'),
    ).version,
    vite: JSON.parse(
      await readFile(join(root, 'apps/invoice/node_modules/vite/package.json'), 'utf8'),
    ).version,
    playwright: JSON.parse(
      await readFile(join(root, 'node_modules/playwright-core/package.json'), 'utf8'),
    ).version,
    power:
      process.platform === 'darwin' ? run('/usr/bin/pmset', '-g', 'batt').split('\n')[0] : null,
  },
  summaries,
  samples,
  serverSamples,
};
const out = join(root, 'test-results', `integrated${smoke ? '-smoke' : ''}.json`);
await mkdir(join(root, 'test-results'), { recursive: true });
await writeFile(out, `${JSON.stringify(report, null, 2)}\n`);
console.log(
  'Verified',
  samples.length,
  'browser traces and',
  serverSamples.length * 2,
  'HTTP batches;',
  relative(root, out),
);
