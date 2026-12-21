/**
 * PRD §11.1, versioned: update one row then obtain the total, by full scan and by a maintained
 * sum. A raw algorithm experiment that bounds what incremental aggregation can gain; it does
 * not exercise a Delta collection (that row is added with M3).
 *
 *   bun benchmarks/delta/aggregate.ts
 *   node benchmarks/delta/aggregate.ts
 *
 * Deterministic data and mutations, 3 warm-up and 7 measured runs per size, medians reported,
 * both strategies checked against each other after every run. Setup is outside the timed loop.
 * Appends its raw samples to benchmarks/delta/results/aggregate-<engine>.json.
 */
import { writeFileSync } from 'node:fs';
import { cpus } from 'node:os';

const bun = (globalThis as { Bun?: { version: string } }).Bun;
const runtime = bun ? `bun ${bun.version}` : `node ${process.versions.node}`;
const MUTATIONS = 2_000;
const WARMUP = 3;
const RUNS = 7;

interface Item {
  quantity: number;
  unitPriceMinor: number;
}

// The same generator as packages/delta/src/testing.ts (mulberry32).
function random(seed: number) {
  let state = seed >>> 0;
  return (bound: number) => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) % bound;
  };
}

function rows(count: number): Item[] {
  const rnd = random(count);
  return Array.from({ length: count }, () => ({
    quantity: 1 + rnd(20),
    unitPriceMinor: 100 + rnd(100_000),
  }));
}

function fullScan(items: Item[], rnd: (bound: number) => number): number {
  let total = 0;
  for (let step = 0; step < MUTATIONS; step++) {
    (items[rnd(items.length)] as Item).quantity = 1 + rnd(20);
    total = 0;
    for (const item of items) total += item.quantity * item.unitPriceMinor;
  }
  return total;
}

function maintained(items: Item[], rnd: (bound: number) => number): number {
  let total = 0;
  for (const item of items) total += item.quantity * item.unitPriceMinor;
  const start = process.hrtime.bigint();
  for (let step = 0; step < MUTATIONS; step++) {
    const item = items[rnd(items.length)] as Item;
    const before = item.quantity * item.unitPriceMinor;
    item.quantity = 1 + rnd(20);
    total += item.quantity * item.unitPriceMinor - before;
  }
  elapsed = Number(process.hrtime.bigint() - start) / 1e6;
  return total;
}
let elapsed = 0;

const median = (values: number[]) => values.toSorted((a, b) => a - b)[values.length >> 1] as number;
const report: Record<string, object> = {};
const samples: Record<string, { fullScanMs: number[]; maintainedMs: number[] }> = {};
for (const count of [1_000, 10_000, 100_000]) {
  const scan: number[] = [];
  const kept: number[] = [];
  for (let run = 0; run < WARMUP + RUNS; run++) {
    const a = rows(count);
    const start = process.hrtime.bigint();
    const expected = fullScan(a, random(run));
    const scanMs = Number(process.hrtime.bigint() - start) / 1e6;
    const actual = maintained(rows(count), random(run));
    if (actual !== expected) throw new Error(`${count} rows: ${actual} !== ${expected}`);
    if (run >= WARMUP) {
      scan.push(scanMs);
      kept.push(elapsed);
    }
  }
  samples[count] = { fullScanMs: scan, maintainedMs: kept };
  report[`${count} rows`] = {
    'full scan (ms)': median(scan).toFixed(3),
    'maintained sum (ms)': median(kept).toFixed(3),
    ratio: `${(median(scan) / median(kept)).toFixed(0)}x`,
  };
}
console.log(`${runtime}: ${MUTATIONS} single-row updates, median of ${RUNS} runs`);
console.table(report);
writeFileSync(
  new URL(`./results/aggregate-${bun ? 'bun' : 'node'}.json`, import.meta.url),
  `${JSON.stringify(
    {
      runtime,
      cpu: cpus()[0]?.model,
      platform: `${process.platform} ${process.arch}`,
      mutations: MUTATIONS,
      warmup: WARMUP,
      runs: RUNS,
      clock: 'process.hrtime.bigint',
      samples,
    },
    null,
    2,
  )}\n`,
);
