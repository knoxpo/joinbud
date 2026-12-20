/** B-SIG exercises the shipped JS graph in a single Bun process. Build @joinbud/signals first. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile } from 'node:fs/promises';
import { cpus, release, totalmem } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { batch, computed, signal } from '../packages/signals/dist/index.js';

const project = fileURLToPath(new URL('../', import.meta.url));
const scenario = {
  id: 'B-SIG',
  version: 1,
  fanouts: [1, 100, 10_000],
  measuredRounds: 30,
  warmupRounds: 2,
  cyclesPerSample: 16,
  readsPerSample: 4_096,
  formula: 'twice(v) + shifted(v) = 2*v + (v+3); v is selected from two writable sources',
  writes:
    'Batch repeated left writes, an inactive right write and switch to left; then repeat equal left value, write inactive right, switch to right.',
  order:
    'Rotate the three fanouts each round. Fresh graph and subscriptions per sample; one warm process.',
};

function hash(content: Uint8Array | string) {
  return createHash('sha256').update(content).digest('hex');
}

function command(name: string, args: string[]) {
  const result = Bun.spawnSync([name, ...args], { cwd: project, stdout: 'pipe', stderr: 'pipe' });
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  return result.stdout.toString().trim();
}

async function fingerprints(paths: string[]) {
  const result: Record<string, string> = {};
  for (const path of paths) result[path] = hash(await readFile(join(project, path)));
  return result;
}

function sample(fanout: number) {
  const before = process.memoryUsage().heapUsed;
  const left = signal(0);
  const right = signal(5);
  const chooseLeft = signal(true);
  const current = computed(() => (chooseLeft() ? left() : right()));
  const twice = computed(() => 2 * current());
  const shifted = computed(() => current() + 3);
  const diamond = computed(() => twice() + shifted());
  const counts = new Uint32Array(fanout);
  const sums = new Float64Array(fanout);
  const start = Bun.nanoseconds();
  const subscriptions = Array.from({ length: fanout }, (_, index) =>
    diamond.subscribe((value) => {
      counts[index]++;
      sums[index] += value;
    }),
  );
  const setupNs = Bun.nanoseconds() - start;
  const liveHeap = process.memoryUsage().heapUsed;

  const writesStart = Bun.nanoseconds();
  for (let i = 0; i < scenario.cyclesPerSample; i++) {
    const base = i * 4;
    batch(() => {
      left.set(base + 1);
      left.set(base + 2);
      right.set(base + 3);
      chooseLeft.set(true);
    });
    left.set(base + 2);
    right.set(base + 4);
    chooseLeft.set(false);
  }
  const writesNs = Bun.nanoseconds() - writesStart;

  let readSum = 0;
  const readStart = Bun.nanoseconds();
  for (let i = 0; i < scenario.readsPerSample; i++) readSum += diamond();
  const readsNs = Bun.nanoseconds() - readStart;
  const stopStart = Bun.nanoseconds();
  for (const stop of subscriptions) stop();
  const teardownNs = Bun.nanoseconds() - stopStart;
  // A real detach prevents later writes from changing any consumer's count or checksum.
  right.set(-1);
  const expectedNotifications = 2 * scenario.cyclesPerSample;
  let expectedSum = 0;
  for (let i = 0; i < scenario.cyclesPerSample; i++)
    expectedSum += 3 * (4 * i + 2) + 3 + (3 * (4 * i + 4) + 3);
  for (let i = 0; i < fanout; i++) {
    assert.equal(counts[i], expectedNotifications, `Wrong notification count at consumer ${i}`);
    assert.equal(sums[i], expectedSum, `Wrong value sum at consumer ${i}`);
  }
  assert.equal(readSum, (3 * 4 * scenario.cyclesPerSample + 3) * scenario.readsPerSample);
  return {
    fanout,
    setupNs,
    writesNs,
    readsNs,
    teardownNs,
    liveHeapDeltaBytes: liveHeap - before,
    output: {
      deliveries: expectedNotifications * fanout,
      sumAcrossConsumers: expectedSum * fanout,
      readSum,
    },
  };
}

function quartiles(values: number[]) {
  const sorted = values.toSorted((a, b) => a - b);
  const at = (p: number) => {
    const idx = p * (sorted.length - 1);
    const lo = Math.floor(idx);
    return sorted[lo] + (idx - lo) * (sorted[Math.ceil(idx)] - sorted[lo]);
  };
  return { q1: at(0.25), median: at(0.5), q3: at(0.75) };
}

const files = [
  'benchmarks/signals.ts',
  'packages/signals/package.json',
  'packages/signals/tsconfig.build.json',
  'package.json',
  'tsconfig.json',
  'bun.lock',
  'Cargo.lock',
];
for (const file of (await readdir(join(project, 'packages/signals/src'))).sort()) {
  if (file.endsWith('.ts') && !file.endsWith('.test.ts'))
    files.push(`packages/signals/src/${file}`);
}
const built = (await readdir(join(project, 'packages/signals/dist')))
  .filter((p) => p.endsWith('.js'))
  .sort()
  .map((p) => `packages/signals/dist/${p}`);
assert(built.includes('packages/signals/dist/index.js'));
const sourceSha256 = await fingerprints(files);
const builtSha256 = await fingerprints(built);
const gitHead = command('git', ['rev-parse', 'HEAD']);
const dirtyInputs = command('git', [
  'status',
  '--porcelain=v1',
  '--untracked-files=all',
  '--',
  ...files,
]);
const raw: Array<ReturnType<typeof sample> & { round: number }> = [];
for (let round = 0; round < scenario.warmupRounds + scenario.measuredRounds; round++) {
  for (let pos = 0; pos < scenario.fanouts.length; pos++) {
    const fanout = scenario.fanouts[(round + pos) % scenario.fanouts.length];
    const result = sample(fanout);
    if (round >= scenario.warmupRounds)
      raw.push({ round: round - scenario.warmupRounds + 1, ...result });
  }
}
assert.deepEqual(await fingerprints(files), sourceSha256, 'Input changed during run');
assert.deepEqual(await fingerprints(built), builtSha256, 'Built output changed during run');
const summaries = scenario.fanouts.map((fanout) => {
  const trials = raw.filter((row) => row.fanout === fanout);
  assert.equal(trials.length, scenario.measuredRounds);
  assert.equal(new Set(trials.map((trial) => JSON.stringify(trial.output))).size, 1);
  return {
    fanout,
    writeCycleNs: quartiles(trials.map((row) => row.writesNs / scenario.cyclesPerSample)),
    cachedReadNs: quartiles(trials.map((row) => row.readsNs / scenario.readsPerSample)),
    subscribeAllNs: quartiles(trials.map((row) => row.setupNs)),
    unsubscribeAllNs: quartiles(trials.map((row) => row.teardownNs)),
    expectedOutput: trials[0].output,
  };
});
let power: string | null = null;
if (process.platform === 'darwin') {
  try {
    power = command('/usr/bin/pmset', ['-g', 'batt']).split('\n')[0];
  } catch {
    /* Power state can be inaccessible to a background host. */
  }
}
const report = {
  schemaVersion: 1,
  measuredAt: new Date().toISOString(),
  scenario,
  scenarioSha256: hash(JSON.stringify(scenario)),
  outputSha256: hash(JSON.stringify(summaries.map((s) => [s.fanout, s.expectedOutput]))),
  source: {
    gitHead,
    dirtyInputs: dirtyInputs.split('\n').filter(Boolean),
    sourceSha256,
    builtSha256,
  },
  environment: {
    runtime: 'bun',
    bun: Bun.version,
    os: process.platform,
    osRelease: release(),
    arch: process.arch,
    cpu: cpus()[0]?.model,
    memoryBytes: totalmem(),
    power,
    target:
      'Compiled ESM from @joinbud/signals; one process, one thread; no explicit garbage collection or cache reset.',
  },
  metric:
    'All elapsed times use the monotonic Bun.nanoseconds clock. Writes include synchronous delivery to observed consumers. Live-heap deltas sample process heap usage and can be negative after GC. They are not allocation or retained-memory counts.',
  summaries,
  raw,
};
const output = join(project, 'test-results', 'signals.json');
await mkdir(join(project, 'test-results'), { recursive: true });
await Bun.write(output, `${JSON.stringify(report, null, 2)}\n`);
console.log(
  `B-SIG: ${raw.length} validated samples, output ${report.outputSha256}, test-results/signals.json`,
);
