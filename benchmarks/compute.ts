/**
 * Iteration 2.7: what Rust compute costs and returns next to the same work in TypeScript.
 * Compares one call on the calling thread, in the shared worker and in a native process, for
 * a tiny call (marshalling dominates), a call with a large argument, and CPU-bound work.
 * Needs the fixture artifacts the compute tests build. Prints medians; writes nothing.
 * Run with `bun benchmarks/compute.ts` after `bun test tests/compute-process.test.ts`.
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { resolve } from 'node:path';
import { type ComputeSignature, call, provideCompute } from '../packages/compute/dist/index.js';
import { provideComputeProcess } from '../packages/compute/dist/process.js';

const root = resolve(import.meta.dirname, '../compute/target/tests');
const wasmPath = resolve(root, 'target/wasm32-unknown-unknown/release/entry.wasm');
const nativePath = resolve(root, 'native/release/compute-server');
if (!existsSync(wasmPath) || !existsSync(nativePath)) {
  console.error('Build the fixtures first: bun test tests/compute-process.test.ts');
  process.exit(1);
}
const wasm = readFileSync(wasmPath);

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

// The same three functions in TypeScript.
const tsTotal = (input: { quantity: number; unitPriceMinor: bigint }) => {
  const total = input.unitPriceMinor * BigInt(input.quantity);
  if (total > 9223372036854775807n || total < -9223372036854775808n) throw new Error('overflow');
  return { totalMinor: total };
};
const tsAverage = (values: number[]) => {
  let sum = 0;
  for (const value of values) sum += value;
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

const median = (values: number[]) => values.toSorted((a, b) => a - b)[values.length >> 1];
async function time(rounds: number, work: () => unknown) {
  const samples: number[] = [];
  for (let i = 0; i < rounds; i++) {
    const start = Bun.nanoseconds();
    await work();
    samples.push((Bun.nanoseconds() - start) / 1000);
  }
  return median(samples);
}

const invoice = { quantity: 3, unitPriceMinor: 400n };
const values = Array.from({ length: 10_000 }, (_, i) => i / 7);
const SPIN_ROUNDS = 2_000_000;
const rows: Record<string, Record<string, string>> = {};
const record = (workload: string, backend: string, micros: number) => {
  rows[workload] ??= {};
  rows[workload][backend] = micros < 100 ? micros.toFixed(2) : micros.toFixed(0);
};

// TypeScript
record('total: tiny call (µs)', 'TypeScript', await time(2000, () => tsTotal(invoice)));
record('average: 10,000 f64 in (µs)', 'TypeScript', await time(300, () => tsAverage(values)));
record(
  `spin: ${SPIN_ROUNDS.toLocaleString('en')} rounds (µs)`,
  'TypeScript',
  await time(5, () => tsSpin(SPIN_ROUNDS)),
);

// WebAssembly: cold start, then warm on this thread and in the worker.
let coldStart = Bun.nanoseconds();
provideCompute(() => wasm);
const first = await call('accounting#calculate_total', TOTAL, [invoice]);
const cold = (Bun.nanoseconds() - coldStart) / 1000;
assert.deepEqual(first, tsTotal(invoice));
assert.equal(await call('accounting#spin', SPIN, [1000]), tsSpin(1000));
for (const [backend, options] of [
  ['WASM, this thread', {}],
  ['WASM, worker', { background: true }],
] as const) {
  await call('accounting#calculate_total', TOTAL, [invoice], options);
  record(
    'total: tiny call (µs)',
    backend,
    await time(2000, () => call('accounting#calculate_total', TOTAL, [invoice], options)),
  );
  record(
    'average: 10,000 f64 in (µs)',
    backend,
    await time(300, () => call('accounting#calculate_average', AVERAGE, [values], options)),
  );
  record(
    `spin: ${SPIN_ROUNDS.toLocaleString('en')} rounds (µs)`,
    backend,
    await time(5, () => call('accounting#spin', SPIN, [SPIN_ROUNDS], options)),
  );
}

// Native process.
coldStart = Bun.nanoseconds();
const server = provideComputeProcess(nativePath);
await call('accounting#calculate_total', TOTAL, [invoice]);
const coldNative = (Bun.nanoseconds() - coldStart) / 1000;
record(
  'total: tiny call (µs)',
  'Native process',
  await time(2000, () => call('accounting#calculate_total', TOTAL, [invoice])),
);
record(
  'average: 10,000 f64 in (µs)',
  'Native process',
  await time(300, () => call('accounting#calculate_average', AVERAGE, [values])),
);
record(
  `spin: ${SPIN_ROUNDS.toLocaleString('en')} rounds (µs)`,
  'Native process',
  await time(5, () => call('accounting#spin', SPIN, [SPIN_ROUNDS])),
);
server.close();

console.table(rows);
console.log(
  `First call, including compile and instantiate: WASM ${cold.toFixed(0)} µs, native process (spawn) ${coldNative.toFixed(0)} µs`,
);
console.log(`Module ${wasm.length} bytes. ${cpus()[0]?.model}, Bun ${Bun.version}.`);
// Let the worker go so the process exits.
provideCompute(() => wasm);
