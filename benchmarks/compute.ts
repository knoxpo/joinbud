/**
 * B-COMPUTE (iteration 2.7, PRD 19): what Rust compute costs and returns next to the same work
 * in TypeScript. Each round measures every workload on every backend once, in rotated order,
 * so a round is one paired observation. Workloads: a tiny call (marshalling dominates), a list
 * of 1,000, 100,000 and 1,000,000 numbers (argument size), the largest again as a typed
 * array, the same size in and out as a `Buffer` (a typed array both ways), and CPU-bound
 * 64-bit mixing.
 * Then the mean of a million numbers already kept inside the module, where nothing crosses.
 * Backends: TypeScript, WebAssembly on the calling thread through the synchronous form and
 * through the usual promise, WebAssembly in the worker, and a native process. Each workload runs once untimed after a backend is switched to, because a
 * new instance grows its memory on its first large call and that would be charged to whichever
 * workload came first. Cold costs are measured apart: compile, instantiate, first call, spawn,
 * and that first large call.
 * So are the worker's queue (a burst of calls waiting for the one worker) and disposal
 * (stopping a running call, and the first call on the worker that replaces it).
 * Every result is checked against the TypeScript implementation.
 * Needs the fixture artifacts the compute tests build: `bun test tests/compute-process.test.ts`.
 * Writes test-results/compute.json. `--smoke` runs three rounds.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { cpus, release, totalmem } from 'node:os';
import { resolve } from 'node:path';
import {
  type ComputeCallOptions,
  type ComputeSignature,
  call as callAsync,
  callSync,
  loadCompute,
  provideCompute,
  provideComputeTransport,
} from '../packages/compute/dist/index.js';
import { provideComputeProcess } from '../packages/compute/dist/process.js';

const project = resolve(import.meta.dirname, '..');
const root = resolve(project, 'compute/target/tests');
const wasmPath = resolve(root, 'target/wasm32-unknown-unknown/release/entry.wasm');
const nativePath = resolve(root, 'native/release/compute-server');
if (!existsSync(wasmPath) || !existsSync(nativePath)) {
  console.error('Build the fixtures first: bun test tests/compute-process.test.ts');
  process.exit(1);
}
const wasm = readFileSync(wasmPath);
const hash = (bytes: string | Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const command = (file: string, args: string[]) =>
  execFileSync(file, args, { cwd: project, encoding: 'utf8' }).trim();

const scenario = {
  name: 'b-compute/4',
  rounds: process.argv.includes('--smoke') ? 3 : 30,
  warmupRounds: 2,
  backends: ['typescript', 'wasm-sync', 'wasm-thread', 'wasm-worker', 'native-process'],
  // `repeat` calls are timed together and divided, so short calls are above timer resolution.
  workloads: [
    { name: 'total', repeat: 500, note: 'one record in, one record out, i64 multiply' },
    { name: 'average-1000', repeat: 200, note: '1,000 f64 in, one f64 out' },
    { name: 'average-100000', repeat: 5, note: '100,000 f64 in, one f64 out' },
    { name: 'average-1000000', repeat: 1, note: '1,000,000 f64 in, one f64 out' },
    { name: 'typed-1000000', repeat: 1, note: '1,000,000 f64 in as a Float64Array' },
    {
      name: 'buffer-1000000',
      repeat: 1,
      note: '1,000,000 f64 in and 1,000,000 out as Float64Array',
    },
    {
      name: 'kept-1000000',
      repeat: 1,
      note: 'mean of 1,000,000 f64 stored in the module by an earlier call; nothing crosses',
    },
    { name: 'spin-2000000', repeat: 1, note: '2,000,000 rounds of 64-bit multiply and rotate' },
  ],
  coldSamples: 30,
  // Background calls submitted together, all waiting on the one worker.
  queueBurst: 64,
  lifecycleSamples: 30,
} as const;
type Backend = (typeof scenario.backends)[number];

const TOTAL: ComputeSignature = [
  [
    [
      'record',
      [
        ['quantity', 'u32'],
        ['unitPriceMinor', 'i64'],
      ],
    ],
  ],
  ['record', [['totalMinor', 'i64']]],
  'string',
];
const AVERAGE: ComputeSignature = [[['list', 'f64']], 'f64', null];
const SPIN: ComputeSignature = [['u32'], 'u64', null];
const KEEP: ComputeSignature = [[['list', 'f64']], 'u32', null];
const KEPT: ComputeSignature = [[], 'f64', null];
const SCALED: ComputeSignature = [[['buffer', 'f64'], 'f64'], ['buffer', 'f64'], null];
// A million results are checked by their length and ends, not printed.
const ends = (values: Float64Array) => [values.length, values[1], values[values.length - 1]];

// The same three functions in TypeScript.
const tsTotal = (input: { quantity: number; unitPriceMinor: bigint }) => {
  const total = input.unitPriceMinor * BigInt(input.quantity);
  if (total > 9223372036854775807n || total < -9223372036854775808n) throw new Error('overflow');
  return { totalMinor: total };
};
const tsAverage = (values: number[]) => {
  let sum = 0;
  for (let i = 0; i < values.length; i++) sum += values[i];
  return values.length ? sum / values.length : 0;
};
// A separate function, so the engine specialises each for one kind of array.
const tsAverageTyped = (values: Float64Array) => {
  let sum = 0;
  for (let i = 0; i < values.length; i++) sum += values[i];
  return values.length ? sum / values.length : 0;
};
const MASK = (1n << 64n) - 1n;
const tsSpin = (rounds: number) => {
  let state = 0x9e3779b97f4a7c15n;
  for (let round = 0; round < rounds; round++) {
    state = ((state ^ BigInt(round)) * 0x100000001b3n) & MASK;
    state = ((state << 17n) | (state >> 47n)) & MASK;
  }
  return state;
};

const invoice = { quantity: 3, unitPriceMinor: 400n };
const lists = new Map(
  [1000, 100_000, 1_000_000].map((n) => [n, Array.from({ length: n }, (_, i) => i / 7)]),
);
/** One workload on one backend: a function that performs it once and returns its result. */
function work(name: string, backend: Backend): () => unknown {
  const options: ComputeCallOptions | undefined =
    backend === 'wasm-worker' ? { background: true } : undefined;
  // The synchronous form on the calling thread; every other backend returns a promise.
  const call = (id: string, signature: ComputeSignature, args: unknown[], o = options) =>
    backend === 'wasm-sync' ? callSync(id, signature, args) : callAsync(id, signature, args, o);
  const [kind, size] = name.split('-');
  if (kind === 'kept') {
    const typed = Float64Array.from(lists.get(Number(size)) as number[]);
    if (backend === 'typescript') return () => tsAverageTyped(typed);
    // Stored on first use, which the untimed run makes: each backend has its own instance.
    let stored = false;
    return async () => {
      if (!stored) await call('accounting#keep_values', KEEP, [typed]);
      stored = true;
      return call('accounting#kept_average', KEPT, []);
    };
  }
  if (kind === 'total')
    return backend === 'typescript'
      ? () => tsTotal(invoice)
      : () => call('accounting#calculate_total', TOTAL, [invoice], options);
  if (kind === 'average' || kind === 'typed' || kind === 'buffer') {
    const list = lists.get(Number(size)) as number[];
    if (kind === 'buffer') {
      const typed = Float64Array.from(list);
      return backend === 'typescript'
        ? () => ends(typed.map((value) => value * 3))
        : async () =>
            ends((await call('accounting#scaled', SCALED, [typed, 3], options)) as Float64Array);
    }
    if (kind === 'typed') {
      const typed = Float64Array.from(list);
      return backend === 'typescript'
        ? () => tsAverageTyped(typed)
        : () => call('accounting#calculate_average', AVERAGE, [typed], options);
    }
    const values = list;
    return backend === 'typescript'
      ? () => tsAverage(values)
      : () => call('accounting#calculate_average', AVERAGE, [values], options);
  }
  return backend === 'typescript'
    ? () => tsSpin(Number(size))
    : () => call('accounting#spin', SPIN, [Number(size)], options);
}
const show = (value: unknown) =>
  JSON.stringify(value, (_, v) => (typeof v === 'bigint' ? `${v}n` : v));

// Cold costs, each on a fresh module or process.
const cold = {
  compileUs: [],
  instantiateUs: [],
  firstCallUs: [],
  firstMillionUs: [],
  spawnFirstCallUs: [],
} as Record<string, number[]>;
const micros = (since: number) => (Bun.nanoseconds() - since) / 1000;
for (let i = 0; i < scenario.coldSamples; i++) {
  let at = Bun.nanoseconds();
  const module = await WebAssembly.compile(wasm);
  cold.compileUs.push(micros(at));
  at = Bun.nanoseconds();
  await WebAssembly.instantiate(module, {});
  cold.instantiateUs.push(micros(at));
  // What an application sees: bytes to first result, through the runtime.
  provideCompute(() => wasm);
  at = Bun.nanoseconds();
  await callAsync('accounting#calculate_total', TOTAL, [invoice]);
  cold.firstCallUs.push(micros(at));
  // The first call with a million numbers on that instance: its memory grows by 8 MiB.
  at = Bun.nanoseconds();
  await callAsync('accounting#calculate_average', AVERAGE, [lists.get(1_000_000)]);
  cold.firstMillionUs.push(micros(at));
  at = Bun.nanoseconds();
  const spawned = provideComputeProcess(nativePath);
  await callAsync('accounting#calculate_total', TOTAL, [invoice]);
  cold.spawnFirstCallUs.push(micros(at));
  spawned.close();
}

// Warm, paired rounds. Switching backend replaces the runtime's module and worker, so each
// switch is followed by one untimed call that brings the instance, worker or process up.
const server = provideComputeProcess(nativePath);
const module = await WebAssembly.compile(wasm);
async function use(backend: Backend) {
  if (backend === 'native-process') provideComputeTransport(server.transport);
  else provideCompute(() => module);
  if (backend === 'wasm-sync') await loadCompute();
  await work('total', backend)();
}

interface Row {
  round: number;
  position: number;
  workload: string;
  backend: Backend;
  perCallUs: number;
}
const raw: Row[] = [];
const outputs: Record<string, string> = {};
for (let round = 0; round < scenario.warmupRounds + scenario.rounds; round++) {
  for (let position = 0; position < scenario.backends.length; position++) {
    // Rotate the order so no backend always runs first or right after another.
    const backend = scenario.backends[(round + position) % scenario.backends.length];
    await use(backend);
    for (const { name, repeat } of scenario.workloads) {
      const once = work(name, backend);
      // Untimed: the instance, worker or process meets this workload's sizes here.
      await once();
      const start = Bun.nanoseconds();
      let result: unknown;
      for (let i = 0; i < repeat; i++) result = await once();
      const perCallUs = micros(start) / repeat;
      const shown = show(result);
      outputs[name] ??= shown;
      assert.equal(shown, outputs[name], `${name} on ${backend}`);
      if (round >= scenario.warmupRounds)
        raw.push({
          round: round - scenario.warmupRounds + 1,
          position,
          workload: name,
          backend,
          perCallUs,
        });
    }
  }
}
server.close();
provideCompute(() => module);

// The worker's queue and its disposal, each sample on the warm worker the rounds left.
const background = { background: true };
const tiny = () => callAsync('accounting#calculate_total', TOTAL, [invoice], background);
const lifecycle = {
  queueMeanUs: [],
  queueLastUs: [],
  stopUs: [],
  replacedFirstCallUs: [],
} as Record<string, number[]>;
await tiny();
for (let i = 0; i < scenario.lifecycleSamples; i++) {
  // Every call is submitted at once; each one's time includes its wait for those ahead.
  let at = Bun.nanoseconds();
  const waits = await Promise.all(
    Array.from({ length: scenario.queueBurst }, () => tiny().then(() => micros(at))),
  );
  lifecycle.queueMeanUs.push(waits.reduce((a, b) => a + b, 0) / waits.length);
  lifecycle.queueLastUs.push(Math.max(...waits));
  // Stop a call that would run for seconds: abort to rejection, then the first call on the
  // worker and instance that replace the stopped ones.
  const running = new AbortController();
  const stopped = callAsync('accounting#spin', SPIN, [4_000_000_000], {
    background: true,
    signal: running.signal,
  }).then(
    () => 'finished',
    (error: { code: string }) => error.code,
  );
  await Bun.sleep(5);
  at = Bun.nanoseconds();
  running.abort();
  assert.equal(await stopped, 'CANCELLED');
  lifecycle.stopUs.push(micros(at));
  at = Bun.nanoseconds();
  await tiny();
  lifecycle.replacedFirstCallUs.push(micros(at));
}

const quartiles = (values: number[]) => {
  const sorted = values.toSorted((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  return { q1: at(0.25), median: at(0.5), q3: at(0.75) };
};
const summaries = scenario.workloads.map(({ name }) => {
  const of = (backend: Backend) =>
    raw.filter((row) => row.workload === name && row.backend === backend);
  const baseline = of('typescript');
  return {
    workload: name,
    output: outputs[name],
    backends: Object.fromEntries(
      scenario.backends.map((backend) => {
        const rows = of(backend);
        assert.equal(rows.length, scenario.rounds);
        return [
          backend,
          {
            perCallUs: quartiles(rows.map((row) => row.perCallUs)),
            // Paired by round: this backend's time over TypeScript's in the same round.
            ratioToTypescript: quartiles(
              rows.map((row, i) => row.perCallUs / baseline[i].perCallUs),
            ),
          },
        ];
      }),
    ),
  };
});

const inputs = [
  'benchmarks/compute.ts',
  'compute/fixtures/accounting/src/lib.rs',
  'compute/joinbud-compute/src/lib.rs',
  'packages/compute/src/index.ts',
  'packages/compute/src/process.ts',
  'packages/compute/src/worker.ts',
];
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
  outputSha256: hash(JSON.stringify(outputs)),
  source: {
    gitHead: command('git', ['rev-parse', 'HEAD']),
    dirtyInputs: command('git', ['status', '--porcelain=v1', '--', ...inputs])
      .split('\n')
      .filter(Boolean),
    sourceSha256: Object.fromEntries(
      inputs.map((path) => [path, hash(readFileSync(resolve(project, path)))]),
    ),
    moduleSha256: hash(wasm),
    moduleBytes: wasm.length,
  },
  environment: {
    runtime: 'bun',
    bun: Bun.version,
    rustc: command('rustc', ['--version']),
    os: process.platform,
    osRelease: release(),
    arch: process.arch,
    cpu: cpus()[0]?.model,
    memoryBytes: totalmem(),
    power,
    target:
      'Release fixture module (opt-level s, LTO) and release native executable; one Bun process; the instance, the worker and the native process are warm in the paired rounds.',
  },
  metric:
    'Microseconds per call on the monotonic Bun.nanoseconds clock, from the call to its decoded result, so validation, encoding, transport and decoding are included. Each observation is the mean of `repeat` consecutive calls. Cold samples each use a fresh module or process.',
  summaries,
  cold: Object.fromEntries(Object.entries(cold).map(([key, values]) => [key, quartiles(values)])),
  lifecycle: Object.fromEntries(
    Object.entries(lifecycle).map(([key, values]) => [key, quartiles(values)]),
  ),
  raw,
  coldRaw: cold,
  lifecycleRaw: lifecycle,
};
mkdirSync(resolve(project, 'test-results'), { recursive: true });
await Bun.write(
  resolve(project, 'test-results/compute.json'),
  `${JSON.stringify(report, null, 2)}\n`,
);

const table: Record<string, Record<string, string>> = {};
for (const summary of summaries) {
  table[summary.workload] = Object.fromEntries(
    Object.entries(summary.backends).map(([backend, s]) => [
      backend,
      `${s.perCallUs.median < 100 ? s.perCallUs.median.toFixed(2) : s.perCallUs.median.toFixed(0)} µs (×${s.ratioToTypescript.median.toPrecision(3)})`,
    ]),
  );
}
console.table(table);
console.log(
  `Cold medians: compile ${report.cold.compileUs.median.toFixed(0)} µs, instantiate ${report.cold.instantiateUs.median.toFixed(0)} µs, first call ${report.cold.firstCallUs.median.toFixed(0)} µs, first call with 1,000,000 numbers ${report.cold.firstMillionUs.median.toFixed(0)} µs, spawn and first call ${report.cold.spawnFirstCallUs.median.toFixed(0)} µs`,
);
console.log(
  `Worker medians: ${scenario.queueBurst} calls at once ${report.lifecycle.queueMeanUs.median.toFixed(0)} µs each on average and ${report.lifecycle.queueLastUs.median.toFixed(0)} µs for the last; stopping a running call ${report.lifecycle.stopUs.median.toFixed(0)} µs; first call on the replacement ${report.lifecycle.replacedFirstCallUs.median.toFixed(0)} µs`,
);
console.log(
  `B-COMPUTE: ${raw.length} validated observations in ${scenario.rounds} paired rounds, output ${report.outputSha256}, test-results/compute.json`,
);
// The worker would keep the process alive.
process.exit(0);
