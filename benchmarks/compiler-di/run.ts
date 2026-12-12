import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, release, totalmem } from 'node:os';
import { join, resolve } from 'node:path';
import { nativeEnvironment } from '../../scripts/native-env';

const root = resolve(import.meta.dir, '../..');
const smoke = process.argv.includes('--smoke');
const hash = (v: string | Buffer) => createHash('sha256').update(v).digest('hex');
function run(cmd: string[], cwd = root) {
  const r = Bun.spawnSync(cmd, { cwd, env: { ...nativeEnvironment, NODE_ENV: 'production' } });
  assert.equal(r.exitCode, 0, r.stderr.toString());
  return r.stdout.toString().trim();
}
const { createInjector, inject, onActivate, onDispose, service, token } = await import(
  '../../packages/di/dist/index'
);
const identity = token<number>('request'),
  value = service(
    () => {
      const owner = inject(identity);
      onActivate(() => {
        state.active++;
        return () => state.active--;
      });
      onDispose(() => state.disposed++);
      return owner;
    },
    { name: 'identity service', providedIn: 'root' },
  );
const state = { active: 0, disposed: 0 };
const scenario = {
  seed: 1941,
  depth: [1, 10, 100],
  lifecycleIterations: 20,
  cachedReads: 400,
  concurrentOwners: 100,
  modules: 64,
  rounds: smoke ? 1 : 30,
  warmups: smoke ? 0 : 2,
};
function depthCase(depth: number) {
  const before = state.disposed;
  let checksum = 0,
    createNs = 0,
    lookupNs = 0,
    disposeNs = 0;
  for (let it = 0; it < scenario.lifecycleIterations; it++) {
    const start = Bun.nanoseconds();
    const root = createInjector({ providers: [{ provide: identity, useValue: it + 1 }] });
    root.activate();
    let leaf = root;
    for (let level = 1; level < depth; level++) {
      leaf = leaf.createChild();
      leaf.activate();
    }
    assert.equal(leaf.get(value), it + 1);
    assert.equal(state.active, 1);
    const ready = Bun.nanoseconds();
    for (let i = 0; i < scenario.cachedReads; i++) checksum += leaf.get(value);
    const done = Bun.nanoseconds();
    root.dispose();
    const end = Bun.nanoseconds();
    assert.equal(state.active, 0);
    createNs += ready - start;
    lookupNs += done - ready;
    disposeNs += end - done;
  }
  assert.equal(
    checksum,
    (scenario.cachedReads * scenario.lifecycleIterations * (scenario.lifecycleIterations + 1)) / 2,
  );
  assert.equal(state.disposed - before, scenario.lifecycleIterations);
  return { depth, createNs, lookupNs, disposeNs, checksum };
}
async function isolation() {
  const before = state.disposed;
  const owners = Array.from({ length: scenario.concurrentOwners }, (_, i) =>
    createInjector({ providers: [{ provide: identity, useValue: scenario.seed + i }] }),
  );
  await Promise.all(
    owners.map(async (owner) => {
      owner.activate();
      await Promise.resolve();
      owner.get(value);
    }),
  );
  assert.equal(state.active, owners.length);
  const observed = await Promise.all(
    owners.toReversed().map(async (owner) => {
      await Promise.resolve();
      const v = owner.get(value);
      owner.dispose();
      return v;
    }),
  );
  assert.deepEqual(observed, owners.map((_, i) => scenario.seed + i).reverse());
  assert.equal(state.active, 0);
  assert.equal(state.disposed - before, owners.length);
  return hash(JSON.stringify(observed));
}
const fixture = join(root, 'apps/compiled-routes');
const cache = join(fixture, '.cache');
mkdirSync(cache, { recursive: true });
const temp = mkdtempSync(join(cache, 'compiler-bench-'));
const inputs = [
  'benchmarks/compiler-di/run.ts',
  'scripts/native-env.ts',
  'package.json',
  'bun.lock',
  'Cargo.lock',
  'rust-toolchain.toml',
  'apps/compiled-routes/package.json',
];
for (const group of [
  'packages/compiler',
  'packages/vite',
  'packages/di',
  'packages/signals',
  'crates/joinbud-analysis',
  'crates/joinbud-compiler',
]) {
  inputs.push(group + (group.startsWith('crates/') ? '/Cargo.toml' : '/package.json'));
  for (const name of readdirSync(join(root, group, 'src')).sort()) {
    if (!name.includes('.test.')) inputs.push(group + '/src/' + name);
  }
}
function checks(paths: string[]) {
  return Object.fromEntries(paths.map((p) => [p, hash(readFileSync(join(root, p)))]));
}
const gitHead = run(['git', 'rev-parse', 'HEAD']);
const dirty = run(['git', 'status', '--porcelain=v1', '--untracked-files=all', '--', ...inputs]);
if (!smoke) assert.equal(dirty, '', 'Commit benchmark inputs before recording.');
const sources = checks(inputs);
const data = Array.from({ length: scenario.modules }, (_, i) => (scenario.seed * i + 17) % 137);
const generated: Record<string, string> = {};
for (let i = 0; i < data.length; i++)
  generated['part' + i + '.ts'] =
    'export function part' + i + '(v:number){return (v+' + data[i] + ')%100003}';
generated['main.ts'] =
  data.map((_, i) => 'import {part' + i + '} from "./part' + i + '.ts"').join('\n') +
  '\nexport function result(input:number){return ' +
  data.reduce((e, _, i) => 'part' + i + '(' + e + ')', 'input') +
  '}';
generated['vite.config.mts'] =
  "import {defineConfig} from 'vite';import {joinbud} from '@joinbud/vite';export default defineConfig(({mode})=>({plugins:mode==='native'?[joinbud({transforms:true})]:[],build:{ssr:'main.ts',outDir:'dist/'+mode,minify:true}}));";
generated['package.json'] = '{"type":"module","private":true}';
const built = [
  'target/debug/joinbud-compiler',
  ...['compiler', 'vite', 'signals', 'di'].flatMap((n) =>
    readdirSync(join(root, 'packages', n, 'dist'))
      .filter((s) => s.endsWith('.js'))
      .map((s) => 'packages/' + n + '/dist/' + s),
  ),
];
const binaries = checks(built);
try {
  for (const [p, s] of Object.entries(generated)) writeFileSync(join(temp, p), s);
  interface Sample {
    round: number;
    order: string[];
    buildNs: Record<string, number>;
    outputSha256: string;
    checkedResult: number;
    depth: ReturnType<typeof depthCase>[];
    isolated: string;
  }
  const raw: Sample[] = [];
  const expected = data.reduce((sum, n) => (sum + n) % 100003, scenario.seed);
  for (let round = -scenario.warmups; round < scenario.rounds; round++) {
    const modes = round % 2 === 0 ? ['native', 'vite'] : ['vite', 'native'];
    const timings: Record<string, number> = {};
    const assets: Record<string, string> = {};
    for (const mode of modes) {
      const start = Bun.nanoseconds();
      run([process.execPath, '--bun', 'vite', 'build', '--mode', mode], temp);
      timings[mode] = Bun.nanoseconds() - start;
      assert.equal(
        run(
          [
            process.execPath,
            '-e',
            `import {result} from './dist/${mode}/main.js';console.log(result(${scenario.seed}))`,
          ],
          temp,
        ),
        String(expected),
      );
      assets[mode] = hash(readFileSync(join(temp, 'dist', mode, 'main.js')));
    }
    assert.equal(assets.native, assets.vite, 'fixed corpus output must be identical');
    const depth = scenario.depth.map((_, i) =>
      depthCase(scenario.depth[(round + scenario.warmups + i) % scenario.depth.length]),
    );
    const isolated = await isolation();
    if (round >= 0)
      raw.push({
        round: round + 1,
        order: modes,
        buildNs: timings,
        outputSha256: assets.native,
        checkedResult: expected,
        depth,
        isolated,
      });
  }
  assert.deepEqual(checks(inputs), sources);
  assert.deepEqual(checks(built), binaries);
  function stats(values: number[]) {
    const a = values.toSorted((x, y) => x - y);
    const at = (p: number) => {
      const i = (a.length - 1) * p;
      return a[Math.floor(i)] + (a[Math.ceil(i)] - a[Math.floor(i)]) * (i % 1);
    };
    return { median: at(0.5), q1: at(0.25), q3: at(0.75), sampleP95: at(0.95) };
  }
  const summary = {
    buildNs: Object.fromEntries(
      ['vite', 'native'].map((m) => [m, stats(raw.map((r) => r.buildNs[m]))]),
    ),
    pairedDifferenceNs: stats(raw.map((r) => r.buildNs.native - r.buildNs.vite)),
    depth: scenario.depth.map((d) => {
      const selected = raw.flatMap((r) => r.depth.filter((row) => row.depth === d));
      return {
        depth: d,
        createAndFirstLookupNs: stats(
          selected.map((s) => s.createNs / scenario.lifecycleIterations),
        ),
        cachedLookupNs: stats(
          selected.map((s) => s.lookupNs / (scenario.lifecycleIterations * scenario.cachedReads)),
        ),
        disposeNs: stats(selected.map((s) => s.disposeNs / scenario.lifecycleIterations)),
      };
    }),
  };
  const report = {
    format: 1,
    measuredAt: new Date().toISOString(),
    gitHead,
    dirty,
    scenario,
    scenarioSha256: hash(JSON.stringify(generated)),
    sources,
    binaries,
    checksums: { app: raw[0].outputSha256, isolation: raw[0].isolated },
    machine: {
      cpu: cpus()[0].model,
      platform: process.platform,
      arch: process.arch,
      os: release(),
      ram: totalmem(),
      power: process.platform === 'darwin' ? run(['pmset', '-g', 'batt']).split('\n')[0] : null,
      bun: Bun.version,
      rust: run(['rustc', '--version']),
      vite: run([process.execPath, '--bun', 'vite', '--version'], fixture),
    },
    method:
      'Each Vite production SSR build uses a new process; package and OS file caches remain warm. Native runs include process startup and real AST transformation on 65 modules. Identical application JS is executed in a fresh process for each variant. In-process DI work rotates depths; one task per owner yields across a microtask before lookups. No forced GC or cold OS/cache claims. P95 is descriptive across samples.',
    summary,
    raw,
  };
  const out = join(
    root,
    'test-results',
    smoke ? 'foundation-compiler-di-smoke.json' : 'foundation-compiler-di.json',
  );
  mkdirSync(join(root, 'test-results'), { recursive: true });
  writeFileSync(out, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ rounds: raw.length, summary, out }, null, 2));
} finally {
  rmSync(temp, { recursive: true, force: true });
}
