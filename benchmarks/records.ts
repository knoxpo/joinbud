/** Verify archived evidence byte-for-byte before accepting locally generated benchmark output. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { archivedChecks, sameGitInputs } from './archived.ts';

const root = resolve(import.meta.dir, '..');
const records = JSON.parse(
  await readFile(resolve(import.meta.dir, 'checksums.json'), 'utf8'),
) as Record<string, string>;
const paths = [...new Bun.Glob('benchmarks/**/*.json').scanSync({ cwd: root })]
  .filter((path) => path !== 'benchmarks/checksums.json')
  .sort();
assert.deepEqual(
  paths,
  Object.keys(records).sort(),
  'Register each archived JSON dataset in benchmarks/checksums.json',
);
for (const path of paths) {
  const bytes = await readFile(resolve(root, path));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), records[path], path);
  const parsed = JSON.parse(bytes.toString());
  assert(parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0, path);
}
console.log(`Verified ${paths.length} archived benchmark datasets.`);

// Rerun each archived workload's smoke mode and compare its rounds-independent workload inputs
// and semantic outputs. Timings and repository source hashes are expected to move.
// biome-ignore lint/suspicious/noExplicitAny: archived reports are heterogeneous JSON.
type Json = Record<string, any>;
const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const smokes: Record<
  string,
  { argv: string[]; out: string; env?: Record<string, string>; build?: string }
> = {
  'compiler-di': {
    argv: ['benchmarks/compiler-di/run.ts'],
    out: 'test-results/foundation-compiler-di-smoke.json',
  },
  hmr: { argv: ['benchmarks/hmr/run.ts'], out: 'test-results/hmr-smoke.json' },
  integration: {
    argv: ['benchmarks/integration/run.ts'],
    out: 'test-results/integrated-smoke.json',
    env: { NODE_ENV: 'production' },
  },
  runtime: {
    argv: ['benchmarks/runtime/run.ts'],
    out: 'test-results/runtime-smoke.json',
    env: { NODE_ENV: 'production' },
  },
  routing: { argv: ['benchmarks/routing/run.mjs'], out: 'test-results/routing-smoke.json' },
  // B-SIG has no separate smoke mode: its full 90-sample run takes about a second.
  signals: {
    argv: ['benchmarks/signals.ts'],
    out: 'test-results/signals.json',
    build: 'packages/signals',
  },
};
/** The smoke scenario differs from the archived one only in its round count. */
function sameScenario(archived: Json, fresh: Json) {
  assert.equal(hash(JSON.stringify(archived.scenario)), archived.scenarioSha256);
  const rescaled = { ...fresh.scenario, rounds: archived.scenario.rounds };
  assert.equal(hash(JSON.stringify(rescaled)), archived.scenarioSha256, 'scenario');
}
function sameRouting(archived: Json, fresh: Json) {
  const dirty = (archived.dirtyInputs ?? []).map((line: string) => line.replace(/^\S+\s+/, ''));
  sameGitInputs(archived.sourceHead, archived.sourceSha256, 40, dirty);
  for (const style of ['explicit', 'files']) {
    const [a, b] = [archived.raw[0].generation[style], fresh.raw[0].generation[style]];
    for (const key of ['initialInputSha256', 'editedInputSha256'])
      assert.equal(b[key], a[key], `${style} ${key}`);
    for (const revision of ['initial', 'edited'])
      assert.equal(b[revision].modelSha256, a[revision].modelSha256, `${style} ${revision}`);
  }
  for (const mode of ['eager', 'lazy']) {
    const [a, b] = [archived.raw[0].navigation[mode], fresh.raw[0].navigation[mode]];
    assert.equal(b.digest, a.digest, `${mode} navigation`);
    // B-ROUTE-SSR documents are byte-identical across runs and loading strategies.
    if (a.ssrDigest) assert.equal(b.ssrDigest, a.ssrDigest, `${mode} streamed documents`);
  }
}
const reproducible: Record<string, [keyof typeof smokes, (a: Json, f: Json) => void]> = {
  'benchmarks/compiler-di/macos-arm64.json': [
    'compiler-di',
    (a, f) => {
      assert.equal(f.scenarioSha256, a.scenarioSha256, 'generated sources');
      assert.deepEqual(f.checksums, a.checksums);
      assert.equal(f.raw[0].outputSha256, a.raw[0].outputSha256);
    },
  ],
  'benchmarks/iteration-1.9/hmr.json': [
    'hmr',
    (a, f) => {
      sameScenario(a, f);
      assert.equal(f.scenario.inputDigest, a.scenario.inputDigest);
    },
  ],
  'benchmarks/iteration-1.9/integrated.json': [
    'integration',
    (a, f) => {
      sameScenario(a, f);
      assert.equal(f.outputSha256, a.outputSha256, 'output');
    },
  ],
  'benchmarks/iteration-1.9/integrated-final.json': [
    'integration',
    (a, f) => {
      sameScenario(a, f);
      assert.equal(f.outputSha256, a.outputSha256, 'output');
    },
  ],
  'benchmarks/iteration-1.9/runtime.json': [
    'runtime',
    (a, f) => {
      sameScenario(a, f);
      assert.deepEqual(f.outputs, a.outputs, 'outputs');
    },
  ],
  'benchmarks/iteration-1.1/signals.json': [
    'signals',
    (a, f) => {
      assert.equal(a.scenarioSha256, hash(JSON.stringify(a.scenario)));
      assert.equal(f.scenarioSha256, a.scenarioSha256, 'scenario');
      assert.equal(f.outputSha256, a.outputSha256, 'output');
      assert.deepEqual(
        f.summaries.map((s: Json) => s.expectedOutput),
        a.summaries.map((s: Json) => s.expectedOutput),
      );
      sameGitInputs(a.source.gitHead, a.source.sourceSha256, 8, a.source.dirtyInputs);
    },
  ],
  'benchmarks/routing/macos-arm64.json': ['routing', sameRouting],
  'benchmarks/routing/macos-arm64-ssr.json': ['routing', sameRouting],
  'benchmarks/iteration-1.9/routing-final.json': ['routing', sameRouting],
};
const fresh = new Map<string, Json>();
for (const path of paths) {
  const entry = reproducible[path];
  if (!entry) continue;
  const [name, compare] = entry;
  if (!fresh.has(name)) {
    const { argv, out, env, build } = smokes[name];
    if (build) {
      const built = Bun.spawnSync([process.execPath, 'run', '--cwd', build, 'build'], {
        cwd: root,
      });
      assert.equal(built.exitCode, 0, `${build} build\n${built.stderr}`);
    }
    const run = Bun.spawnSync([process.execPath, ...argv, '--smoke'], {
      cwd: root,
      env: { ...process.env, ...env },
    });
    assert.equal(run.exitCode, 0, `${name} smoke\n${run.stdout}\n${run.stderr}`);
    fresh.set(name, JSON.parse(await readFile(resolve(root, out), 'utf8')));
  }
  try {
    compare(JSON.parse(await readFile(resolve(root, path), 'utf8')), fresh.get(name) as Json);
  } catch (cause) {
    throw new Error(`${path} no longer reproduces under ${name} --smoke`, { cause });
  }
}
// Every other dataset is checked against its own raw rows, its current workload definition and
// the input blobs of its recorded commit. No archived report is accepted on its checksum alone.
for (const path of paths) {
  if (reproducible[path]) continue;
  const check = archivedChecks[path];
  assert(check, `${path} needs a smoke rerun or an archived-input check (benchmarks/archived.ts)`);
  try {
    check(JSON.parse(await readFile(resolve(root, path), 'utf8')));
  } catch (cause) {
    throw new Error(`${path} failed its archived-input check`, { cause });
  }
}
const archived = paths.filter((path) => !reproducible[path]).length;
console.log(
  `Reproduced ${paths.length - archived} datasets from smoke reruns and checked ${archived} archived inputs and outputs.`,
);
