/**
 * T-04: the same live query in Delta and in TanStack DB, on the workload both support today:
 * `where quantity > 2 -> group by department -> sum(amount)`, then single-row updates, each
 * followed by a read of one group's total.
 *
 *   bun benchmarks/delta/tanstack.ts
 *   node benchmarks/delta/tanstack.ts
 *
 * Equal semantics: same rows, same seeded updates, the total is read after every update in
 * both, and the sum of everything read must match. Setup (collection plus first query result)
 * is timed separately from updates. 3 warm-up and 7 measured runs, medians. TanStack DB is a
 * larger product (sync, optimistic writes, SQL-like queries); this measures two overlaps only.
 * TanStack DB gets the BTree index it recommends for each query; joins are not compared.
 */
import { writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import {
  BTreeIndex,
  createCollection,
  createLiveQueryCollection,
  gt,
  localOnlyCollectionOptions,
  sum,
} from '@tanstack/db';
import { collection } from '../../packages/delta/dist/collections/index.js';

const bun = (globalThis as { Bun?: { version: string } }).Bun;
const runtime = bun ? `bun ${bun.version}` : `node ${process.versions.node}`;
const UPDATES = 2_000;
const WARMUP = 3;
const RUNS = 7;
const GROUP = 7;

interface Item {
  id: number;
  department: number;
  quantity: number;
  amount: number;
}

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
const PRICE = 250;
function rows(count: number): Item[] {
  const rnd = random(count);
  return Array.from({ length: count }, (_, id) => {
    const quantity = rnd(20);
    return { id, department: id % 50, quantity, amount: quantity * PRICE };
  });
}
const ms = (start: bigint) => Number(process.hrtime.bigint() - start) / 1e6;

interface Result {
  setupMs: number;
  updateMs: number;
  checksum: number;
}

function delta(items: Item[], seed: number): Result {
  let start = process.hrtime.bigint();
  const table = collection({ key: (item: Item) => item.id, initial: items });
  const total = table
    .filter((item) => item.quantity > 2)
    .groupBy((item) => item.department)
    .sum((item) => item.amount)
    .row(GROUP);
  let checksum = total()?.value ?? 0;
  const setupMs = ms(start);
  const rnd = random(seed);
  start = process.hrtime.bigint();
  for (let step = 0; step < UPDATES; step++) {
    const quantity = rnd(20);
    table.patch(rnd(items.length), { quantity, amount: quantity * PRICE });
    checksum += total()?.value ?? 0;
  }
  const updateMs = ms(start);
  table.dispose();
  return { setupMs, updateMs, checksum };
}

async function tanstack(items: Item[], seed: number): Promise<Result> {
  let start = process.hrtime.bigint();
  const table = createCollection(
    localOnlyCollectionOptions<Item, number>({ getKey: (item) => item.id, initialData: items }),
  );
  // The index TanStack DB asks for on this query.
  table.createIndex((row) => row.quantity, { indexType: BTreeIndex });
  const totals = createLiveQueryCollection({
    startSync: true,
    query: (q) =>
      q
        .from({ item: table })
        .where(({ item }) => gt(item.quantity, 2))
        .groupBy(({ item }) => item.department)
        .select(({ item }) => ({ department: item.department, total: sum(item.amount) })),
  });
  await totals.preload();
  let checksum = totals.get(GROUP)?.total ?? 0;
  const setupMs = ms(start);
  const rnd = random(seed);
  start = process.hrtime.bigint();
  for (let step = 0; step < UPDATES; step++) {
    const quantity = rnd(20);
    table.update(rnd(items.length), (draft) => {
      draft.quantity = quantity;
      draft.amount = quantity * PRICE;
    });
    checksum += totals.get(GROUP)?.total ?? 0;
  }
  const updateMs = ms(start);
  await totals.cleanup();
  await table.cleanup();
  return { setupMs, updateMs, checksum };
}

// Second query: the ten largest amounts, read after every update.
function deltaSorted(items: Item[], seed: number): Result {
  let start = process.hrtime.bigint();
  const table = collection({ key: (item: Item) => item.id, initial: items });
  const top = table.sortBy((a, b) => b.amount - a.amount).limit(10);
  const read = () => top.snapshot().reduce((sum, item) => sum + item.amount, 0);
  let checksum = read();
  const setupMs = ms(start);
  const rnd = random(seed);
  start = process.hrtime.bigint();
  for (let step = 0; step < UPDATES; step++) {
    const quantity = rnd(20);
    table.patch(rnd(items.length), { quantity, amount: quantity * PRICE });
    checksum += read();
  }
  const updateMs = ms(start);
  table.dispose();
  return { setupMs, updateMs, checksum };
}

async function tanstackSorted(items: Item[], seed: number): Promise<Result> {
  let start = process.hrtime.bigint();
  const table = createCollection(
    localOnlyCollectionOptions<Item, number>({ getKey: (item) => item.id, initialData: items }),
  );
  table.createIndex((row) => row.amount, { indexType: BTreeIndex });
  const top = createLiveQueryCollection({
    startSync: true,
    query: (q) =>
      q
        .from({ item: table })
        .orderBy(({ item }) => item.amount, 'desc')
        .limit(10),
  });
  await top.preload();
  const read = () => top.toArray.reduce((sum, item) => sum + item.amount, 0);
  let checksum = read();
  const setupMs = ms(start);
  const rnd = random(seed);
  start = process.hrtime.bigint();
  for (let step = 0; step < UPDATES; step++) {
    const quantity = rnd(20);
    table.update(rnd(items.length), (draft) => {
      draft.quantity = quantity;
      draft.amount = quantity * PRICE;
    });
    checksum += read();
  }
  const updateMs = ms(start);
  await top.cleanup();
  await table.cleanup();
  return { setupMs, updateMs, checksum };
}

const median = (values: number[]) => values.toSorted((a, b) => a - b)[values.length >> 1] as number;
const report: Record<string, object> = {};
const samples: Record<string, Record<string, number[]>> = {};
const queries = {
  'where -> groupBy -> sum': [delta, tanstack],
  'orderBy desc -> limit 10': [deltaSorted, tanstackSorted],
} as const;
for (const [query, [ours_, theirs_]] of Object.entries(queries))
  for (const count of [1_000, 10_000, 100_000]) {
    const kept: Record<string, number[]> = {
      deltaSetupMs: [],
      deltaUpdateMs: [],
      tanstackSetupMs: [],
      tanstackUpdateMs: [],
    };
    for (let run = 0; run < WARMUP + RUNS; run++) {
      const ours = ours_(rows(count), run);
      const theirs = await theirs_(rows(count), run);
      if (ours.checksum !== theirs.checksum)
        throw new Error(
          `${query}, ${count} rows: delta read ${ours.checksum}, tanstack ${theirs.checksum}`,
        );
      if (run < WARMUP) continue;
      (kept.deltaSetupMs as number[]).push(ours.setupMs);
      (kept.deltaUpdateMs as number[]).push(ours.updateMs);
      (kept.tanstackSetupMs as number[]).push(theirs.setupMs);
      (kept.tanstackUpdateMs as number[]).push(theirs.updateMs);
    }
    samples[`${query}, ${count}`] = kept;
    const perUpdate = (values: number[]) => (median(values) * 1000) / UPDATES;
    const d = perUpdate(kept.deltaUpdateMs as number[]);
    const t = perUpdate(kept.tanstackUpdateMs as number[]);
    report[`${query}, ${count} rows`] = {
      'delta update (us)': d.toFixed(2),
      'tanstack update (us)': t.toFixed(2),
      'delta / tanstack': `${(d / t).toFixed(2)}x`,
      'delta setup (ms)': median(kept.deltaSetupMs as number[]).toFixed(1),
      'tanstack setup (ms)': median(kept.tanstackSetupMs as number[]).toFixed(1),
    };
  }
console.log(`${runtime}: ${UPDATES} single-row updates, each followed by a read of the result`);
console.table(report);
writeFileSync(
  new URL(`./results/tanstack-${bun ? 'bun' : 'node'}.json`, import.meta.url),
  `${JSON.stringify(
    {
      runtime,
      tanstackDb: '1.0.0-rc.1.10',
      cpu: cpus()[0]?.model,
      platform: `${process.platform} ${process.arch}`,
      updates: UPDATES,
      warmup: WARMUP,
      runs: RUNS,
      samples,
    },
    null,
    2,
  )}\n`,
);
