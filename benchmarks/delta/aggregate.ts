/**
 * PRD §11.1, versioned: update one row then obtain the total, by full scan and by a maintained
 * sum (raw algorithm bounds), and through a Delta collection (`items.patch` then `sum()`),
 * which pays for immutable rows, change records and the signal graph. B-05, T-03.
 * A second table times other collection work at 100,000 rows (B-06, B-07, B-09).
 * Build @joinbud/delta first.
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
import { collection } from '../../packages/delta/dist/collections/index.js';
import { batch } from '../../packages/delta/dist/index.js';
import { transaction } from '../../packages/delta/dist/transaction.js';

const bun = (globalThis as { Bun?: { version: string } }).Bun;
const runtime = bun ? `bun ${bun.version}` : `node ${process.versions.node}`;
const MUTATIONS = 2_000;
const WARMUP = 3;
const RUNS = 7;

interface Item {
  id: number;
  department: number;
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
  return Array.from({ length: count }, (_, id) => ({
    id,
    department: id % 50,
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

const amount = (item: Item) => item.quantity * item.unitPriceMinor;
const ms = (start: bigint) => Number(process.hrtime.bigint() - start) / 1e6;

// The same mutations through a Delta collection, reading the total after each one.
function delta(items: Item[], rnd: (bound: number) => number): number {
  const table = collection({ key: (item: Item) => item.id, initial: items });
  const sum = table.sum(amount);
  let total = sum();
  const start = process.hrtime.bigint();
  for (let step = 0; step < MUTATIONS; step++) {
    table.patch(rnd(items.length), { quantity: 1 + rnd(20) });
    total = sum();
  }
  deltaElapsed = ms(start);
  table.dispose();
  return total;
}
let deltaElapsed = 0;

const median = (values: number[]) => values.toSorted((a, b) => a - b)[values.length >> 1] as number;
const report: Record<string, object> = {};
const samples: Record<string, { fullScanMs: number[]; maintainedMs: number[]; deltaMs: number[] }> =
  {};
for (const count of [1_000, 10_000, 100_000]) {
  const scan: number[] = [];
  const kept: number[] = [];
  const viaDelta: number[] = [];
  for (let run = 0; run < WARMUP + RUNS; run++) {
    const a = rows(count);
    const start = process.hrtime.bigint();
    const expected = fullScan(a, random(run));
    const scanMs = Number(process.hrtime.bigint() - start) / 1e6;
    const actual = maintained(rows(count), random(run));
    if (actual !== expected) throw new Error(`${count} rows: ${actual} !== ${expected}`);
    const collected = delta(rows(count), random(run));
    if (collected !== expected)
      throw new Error(`${count} rows: delta ${collected} !== ${expected}`);
    if (run >= WARMUP) {
      scan.push(scanMs);
      kept.push(elapsed);
      viaDelta.push(deltaElapsed);
    }
  }
  samples[count] = { fullScanMs: scan, maintainedMs: kept, deltaMs: viaDelta };
  report[`${count} rows`] = {
    'full scan (ms)': median(scan).toFixed(3),
    'maintained sum (ms)': median(kept).toFixed(3),
    'delta collection (ms)': median(viaDelta).toFixed(3),
    'full scan / delta': `${(median(scan) / median(viaDelta)).toFixed(0)}x`,
    'delta / maintained': `${(median(viaDelta) / median(kept)).toFixed(0)}x`,
  };
}

// Other collection work at 100,000 rows: median of RUNS, each on a fresh collection.
const SIZE = 100_000;
const STEPS = 1_000;
const work: Record<string, (items: Item[]) => number> = {
  'cold build of sum (ms)'(items) {
    const table = collection({ key: (item: Item) => item.id, initial: items });
    const start = process.hrtime.bigint();
    table.sum(amount)();
    return ms(start);
  },
  'patch + filter -> groupBy -> sum (us/op)'(items) {
    const table = collection({ key: (item: Item) => item.id, initial: items });
    const groups = table
      .filter((item) => item.quantity > 2)
      .groupBy((item) => item.department)
      .sum(amount);
    const group = groups.row(7);
    group();
    const rnd = random(1);
    const start = process.hrtime.bigint();
    for (let step = 0; step < STEPS; step++) {
      table.patch(rnd(SIZE), { quantity: rnd(20) });
      group();
    }
    return (ms(start) * 1000) / STEPS;
  },
  'patch + full snapshot() (us/op)'(items) {
    const table = collection({ key: (item: Item) => item.id, initial: items });
    const rnd = random(1);
    const start = process.hrtime.bigint();
    for (let step = 0; step < 100; step++) {
      table.patch(rnd(SIZE), { quantity: rnd(20) });
      table.snapshot();
    }
    return (ms(start) * 1000) / 100;
  },
  'replaceAll, every row changed, with a live sum (ms)'(items) {
    const table = collection({ key: (item: Item) => item.id, initial: items });
    const sum = table.sum(amount);
    sum();
    const next = items.map((item) => ({ ...item, quantity: item.quantity + 1 }));
    const start = process.hrtime.bigint();
    table.replaceAll(next);
    sum();
    return ms(start);
  },
  // B-06: a threshold change is a new predicate, so the view is rebuilt from every row.
  'global predicate change: rebuild filter -> groupBy -> sum (ms)'(items) {
    const table = collection({ key: (item: Item) => item.id, initial: items });
    const build = (threshold: number) =>
      table
        .filter((item) => item.quantity > threshold)
        .groupBy((item) => item.department)
        .sum(amount);
    const first = build(2);
    first.size();
    const start = process.hrtime.bigint();
    first.dispose();
    build(5).size();
    return ms(start);
  },
  // B-07: a sorted view with a window; every patch moves the row.
  'sorted: patch + read top 10 (us/op)'(items) {
    const table = collection({ key: (item: Item) => item.id, initial: items });
    const top = table.sortBy((a, b) => amount(b) - amount(a)).limit(10);
    top.snapshot();
    const rnd = random(1);
    const start = process.hrtime.bigint();
    for (let step = 0; step < STEPS; step++) {
      table.patch(rnd(SIZE), { quantity: 1 + rnd(20) });
      top.snapshot();
    }
    return (ms(start) * 1000) / STEPS;
  },
  'min: patch a row that is not the minimum (us/op)'(items) {
    const table = collection({ key: (item: Item) => item.id, initial: items });
    const min = table.min(amount);
    min();
    const rnd = random(1);
    const start = process.hrtime.bigint();
    for (let step = 0; step < STEPS; step++) {
      table.patch(rnd(SIZE), { quantity: 2 + rnd(20) });
      min();
    }
    return (ms(start) * 1000) / STEPS;
  },
  'min: remove the only minimum, forcing a rescan (ms/op)'(items) {
    const table = collection({ key: (item: Item) => item.id, initial: items });
    const min = table.min((item) => item.id);
    min();
    const start = process.hrtime.bigint();
    for (let id = 0; id < 20; id++) {
      table.remove(id);
      min();
    }
    return ms(start) / 20;
  },
  // B-08: 100,000 items joined to 50 departments, one department per item.
  'join 1:1 per item: patch an item (us/op)'(items) {
    const table = collection({ key: (item: Item) => item.id, initial: items });
    const departments = collection({
      key: (row: { id: number; floor: number }) => row.id,
      initial: Array.from({ length: 50 }, (_, id) => ({ id, floor: id % 5 })),
    });
    const joined = table.join(
      departments,
      (item) => item.department,
      (row) => row.id,
    );
    joined.size();
    const rnd = random(1);
    const start = process.hrtime.bigint();
    for (let step = 0; step < STEPS; step++) table.patch(rnd(SIZE), { quantity: rnd(20) });
    joined.size();
    return (ms(start) * 1000) / STEPS;
  },
  'join fan-out: patch a department matched by 2,000 items (ms/op)'(items) {
    const table = collection({ key: (item: Item) => item.id, initial: items });
    const departments = collection({
      key: (row: { id: number; floor: number }) => row.id,
      initial: Array.from({ length: 50 }, (_, id) => ({ id, floor: id % 5 })),
    });
    const joined = table.join(
      departments,
      (item) => item.department,
      (row) => row.id,
    );
    joined.size();
    const start = process.hrtime.bigint();
    for (let step = 0; step < 20; step++) departments.patch(step, { floor: 9 });
    joined.size();
    return ms(start) / 20;
  },
  // B-08 skew: half the items share one join value, which five departments also carry, so
  // each of those items joins five times (250,000 of the 300,000 output rows).
  'join skewed many-to-many: patch an item with 5 matches (us/op)'(items) {
    const { table, joined } = skewed(items);
    const start = process.hrtime.bigint();
    for (let step = 0; step < STEPS; step++) table.patch(step * 2, { quantity: step % 20 });
    joined.size();
    return (ms(start) * 1000) / STEPS;
  },
  'join skewed many-to-many: patch a department matched by 50,000 items (ms/op)'(items) {
    const { departments, joined } = skewed(items);
    const start = process.hrtime.bigint();
    for (let step = 0; step < 5; step++) departments.patch(step, { floor: 9 });
    joined.size();
    return ms(start) / 5;
  },
  'join skewed many-to-many: cold build of 300,000 pairs (ms)'(items) {
    const start = process.hrtime.bigint();
    const { joined } = skewed(items);
    if (joined.size() !== 300_000) throw new Error(`skewed join built ${joined.size()} rows`);
    return ms(start);
  },
  // B-12: ten patches with a live sum, as a batch, a committed and an aborted transaction.
  'batch of 10 patches (us)'(items) {
    return ten(items, (work) => batch(work));
  },
  'transaction of 10 patches, committed (us)'(items) {
    return ten(items, (work) => transaction(work));
  },
  'transaction of 10 patches, rolled back (us)'(items) {
    return ten(items, (work) => {
      try {
        transaction(() => {
          work();
          throw new Error('abort');
        });
      } catch {}
    });
  },
};
function skewed(items: Item[]) {
  // Even ids join on 0; odd ids keep one of 49 other values.
  const table = collection({
    key: (item: Item) => item.id,
    initial: items.map((item) => ({ ...item, department: item.id % 2 ? 1 + (item.id % 49) : 0 })),
  });
  const departments = collection({
    key: (row: { id: number; name: number; floor: number }) => row.id,
    initial: [
      ...Array.from({ length: 5 }, (_, id) => ({ id, name: 0, floor: id })),
      ...Array.from({ length: 49 }, (_, index) => ({ id: 5 + index, name: 1 + index, floor: 0 })),
    ],
  });
  const joined = table.join(
    departments,
    (item) => item.department,
    (row) => row.name,
  );
  joined.size();
  return { table, departments, joined };
}
function ten(items: Item[], run: (work: () => void) => void): number {
  const table = collection({ key: (item: Item) => item.id, initial: items });
  const sum = table.sum(amount);
  sum();
  const rnd = random(1);
  const start = process.hrtime.bigint();
  for (let step = 0; step < STEPS; step++) {
    run(() => {
      for (let i = 0; i < 10; i++) table.patch(rnd(SIZE), { quantity: rnd(20) });
    });
    sum();
  }
  return (ms(start) * 1000) / STEPS;
}
// B-06 crossover: change a share of the rows one by one in a batch, or hand over all rows.
for (const share of [1, 10, 50, 100]) {
  const changed = (SIZE * share) / 100;
  const setup = (items: Item[]) => {
    const table = collection({ key: (item: Item) => item.id, initial: items });
    const groups = table
      .filter((item) => item.quantity > 2)
      .groupBy((item) => item.department)
      .sum(amount);
    groups.size();
    return { table, groups };
  };
  work[`dense ${share}%: patch each changed row in one batch (ms)`] = (items) => {
    const { table, groups } = setup(items);
    const start = process.hrtime.bigint();
    batch(() => {
      for (let id = 0; id < changed; id++)
        table.patch(id, { quantity: (items[id] as Item).quantity + 1 });
    });
    groups.size();
    return ms(start);
  };
  work[`dense ${share}%: replaceAll with the new rows (ms)`] = (items) => {
    const { table, groups } = setup(items);
    const next = items.map((item) =>
      item.id < changed ? { ...item, quantity: item.quantity + 1 } : item,
    );
    const start = process.hrtime.bigint();
    table.replaceAll(next);
    groups.size();
    return ms(start);
  };
}
const collectionReport: Record<string, string> = {};
const collectionSamples: Record<string, number[]> = {};
for (const [name, measure] of Object.entries(work)) {
  const times: number[] = [];
  for (let run = 0; run < WARMUP + RUNS; run++) {
    const time = measure(rows(SIZE));
    if (run >= WARMUP) times.push(time);
  }
  collectionSamples[name] = times;
  collectionReport[name] = median(times).toFixed(3);
}
console.log(`${runtime}: ${MUTATIONS} single-row updates, median of ${RUNS} runs`);
console.table(report);
console.log(`Delta collection, ${SIZE} rows`);
console.table(collectionReport);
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
      collectionSamples,
    },
    null,
    2,
  )}\n`,
);
