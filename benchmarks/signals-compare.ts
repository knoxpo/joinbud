/**
 * Compares the shipped @joinbud/signals graph with two reference libraries on the same
 * workloads. Prints medians; writes nothing. The frozen B-SIG workload stays in signals.ts.
 * Run with `bun run bench:signals:compare` (builds @joinbud/signals first).
 */
import assert from 'node:assert/strict';
import * as preact from '@preact/signals-core';
import * as alien from 'alien-signals';
import * as joinbud from '../packages/signals/dist/index.js';

interface Cell<T> {
  get(): T;
  set?(value: T): void;
}
interface Library {
  name: string;
  signal<T>(value: T): Required<Cell<T>>;
  computed<T>(read: () => T): Cell<T>;
  /** Run `listener` whenever the cell changes; returns a stop function. */
  observe<T>(cell: Cell<T>, listener: (value: T) => void): () => void;
}

const libraries: Library[] = [
  {
    name: 'joinbud',
    signal: (value) => {
      const s = joinbud.signal(value);
      return { get: s, set: s.set };
    },
    computed: (read) => ({ get: joinbud.computed(read) }),
    observe: (cell, listener) =>
      (cell.get as joinbud.ReadonlySignal<never>).subscribe(listener as (value: never) => void),
  },
  {
    name: 'preact',
    signal: (value) => {
      const s = preact.signal(value);
      return {
        get: () => s.value,
        set: (next) => {
          s.value = next;
        },
      };
    },
    computed: (read) => {
      const c = preact.computed(read);
      return { get: () => c.value };
    },
    observe: (cell, listener) => preact.effect(() => listener(cell.get())),
  },
  {
    name: 'alien',
    signal: (value) => {
      const s = alien.signal(value);
      return { get: s, set: (next) => void s(next) };
    },
    computed: (read) => ({ get: alien.computed(read) }),
    observe: (cell, listener) => alien.effect(() => listener(cell.get())),
  },
];

const ROUNDS = 15;
function median(values: number[]) {
  return values.toSorted((a, b) => a - b)[values.length >> 1];
}
function timed(work: () => void) {
  const start = Bun.nanoseconds();
  work();
  return Bun.nanoseconds() - start;
}

/** ns to create one signal plus one computed over it and read it once; bytes retained per pair. */
function create(lib: Library) {
  const count = 100_000;
  Bun.gc(true);
  const before = process.memoryUsage().heapUsed;
  const kept: Cell<number>[] = [];
  const ns = timed(() => {
    for (let i = 0; i < count; i++) {
      const source = lib.signal(i);
      const derived = lib.computed(() => source.get() + 1);
      derived.get();
      kept.push(derived);
    }
  });
  Bun.gc(true);
  const bytes = (process.memoryUsage().heapUsed - before) / count;
  assert.equal(kept[count - 1].get(), count);
  return { ns: ns / count, bytes };
}

/** ns per node for one write propagating through an observed chain. */
function chain(lib: Library) {
  const depth = 1_000;
  const writes = 50;
  const head = lib.signal(0);
  let tail: Cell<number> = head;
  for (let i = 0; i < depth; i++) {
    const previous = tail;
    tail = lib.computed(() => previous.get() + 1);
  }
  let seen = 0;
  const stop = lib.observe(tail, (value) => {
    seen = value;
  });
  const ns = timed(() => {
    for (let i = 1; i <= writes; i++) head.set(i);
  });
  assert.equal(seen, writes + depth);
  stop();
  return { ns: ns / writes / depth };
}

/** ns per write when one observed computed sums 1,000 sources and one of them changes. */
function fanIn(lib: Library) {
  const width = 1_000;
  const writes = 200;
  const sources = Array.from({ length: width }, (_, i) => lib.signal(i));
  const sum = lib.computed(() => {
    let total = 0;
    for (const source of sources) total += source.get();
    return total;
  });
  let seen = 0;
  const stop = lib.observe(sum, (value) => {
    seen = value;
  });
  const base = (width * (width - 1)) / 2;
  const ns = timed(() => {
    for (let i = 1; i <= writes; i++) sources[i % width].set(-i);
  });
  assert.notEqual(seen, base);
  stop();
  return { ns: ns / writes };
}

/** ns per write delivered to 1,000 observers of one signal. */
function fanOut(lib: Library) {
  const width = 1_000;
  const writes = 200;
  const source = lib.signal(0);
  let deliveries = 0;
  const stops = Array.from({ length: width }, () =>
    lib.observe(source, () => {
      deliveries++;
    }),
  );
  deliveries = 0;
  const ns = timed(() => {
    for (let i = 1; i <= writes; i++) source.set(i);
  });
  assert.equal(deliveries, width * writes);
  for (const stop of stops) stop();
  return { ns: ns / writes / width };
}

const rows: Record<string, Record<string, string>> = {};
const record = (metric: string, lib: string, value: number, digits = 0) => {
  rows[metric] ??= {};
  rows[metric][lib] = value.toFixed(digits);
};
for (const lib of libraries) {
  const samples = { create: [], bytes: [], chain: [], fanIn: [], fanOut: [] } as Record<
    string,
    number[]
  >;
  for (let round = 0; round < ROUNDS + 2; round++) {
    const made = create(lib);
    const results = {
      create: made.ns,
      bytes: made.bytes,
      chain: chain(lib).ns,
      fanIn: fanIn(lib).ns,
      fanOut: fanOut(lib).ns,
    };
    if (round >= 2) for (const [key, value] of Object.entries(results)) samples[key].push(value);
  }
  record('create signal+computed (ns)', lib.name, median(samples.create));
  record('retained per pair (bytes)', lib.name, median(samples.bytes));
  record('chain 1,000 deep (ns/node)', lib.name, median(samples.chain), 1);
  record('fan-in 1,000 wide (ns/write)', lib.name, median(samples.fanIn));
  record('fan-out 1,000 observers (ns/delivery)', lib.name, median(samples.fanOut), 1);
}
console.table(rows);
