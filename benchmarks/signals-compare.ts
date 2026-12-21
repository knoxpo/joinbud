/**
 * Compares the shipped @joinbud/signals graph with two reference libraries on the same
 * workloads. The frozen B-SIG workload stays in signals.ts.
 *
 * joinbud is measured twice: through `subscribe` (the graph alone) and through a scoped
 * `effect` (graph plus lifecycle scheduler). Ratios against alien show which layer a change
 * moved.
 *
 *   bun run bench:signals:compare             # Bun (JavaScriptCore), builds the package first
 *   bun run bench:signals:check               # same, then fail if a ratio exceeds its budget
 *   node --expose-gc benchmarks/signals-compare.ts   # V8, after building the package
 *
 * Flags: --check (enforce signals-compare.budget.json), --json <path> (write results).
 */
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import * as preact from '@preact/signals-core';
import * as alien from 'alien-signals';
import * as delta from '../packages/delta/dist/index.js';
import * as joinbud from '../packages/signals/dist/index.js';

// ---------------------------------------------------------------------------------------------
// Portable clock and collector: the same file runs on Bun and on Node with --expose-gc.

const bun = (globalThis as { Bun?: { nanoseconds(): number; gc(force: boolean): void } }).Bun;
const nodeGc = (globalThis as { gc?: () => void }).gc;
if (!bun && !nodeGc) throw new Error('Run Node with --expose-gc');
const now = bun ? () => bun.nanoseconds() : () => Number(process.hrtime.bigint());
const gc = bun ? () => bun.gc(true) : () => nodeGc?.();
const runtime = bun ? `bun ${process.versions.bun}` : `node ${process.versions.node}`;

function timed(work: () => void) {
  const start = now();
  work();
  return now() - start;
}
function quantile(sorted: number[], q: number) {
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
}
function summary(values: number[]) {
  const sorted = values.toSorted((a, b) => a - b);
  const median = quantile(sorted, 0.5);
  // Interquartile range as a share of the median: how far to trust a row.
  return { median, spread: (quantile(sorted, 0.75) - quantile(sorted, 0.25)) / median };
}

// ---------------------------------------------------------------------------------------------
// Adapters. `observe` runs the listener now and on every change, like an effect.

interface Cell<T> {
  get(): T;
  set?(value: T): void;
}
interface Library {
  name: string;
  signal<T>(value: T): Required<Cell<T>>;
  computed<T>(read: () => T): Cell<T>;
  observe<T>(cell: Cell<T>, listener: (value: T) => void): () => void;
  batch(change: () => void): void;
  /** Deliver queued effects. Synchronous libraries have nothing to do. */
  flush(): void;
  /** Track `read`, call `notify` when it may have changed: one React render plus commit. */
  mount(read: () => void, notify: () => void): () => void;
}

const jSignal = <T>(value: T) => {
  const s = joinbud.signal(value);
  return { get: s, set: (next: T) => s.set(next) };
};
const jMount = (read: () => void, notify: () => void) =>
  joinbud.captureSignalReads(read).subscribe(notify);
const scope = joinbud.createReactiveScope();
scope.activate();
// @joinbud/delta is a separate kernel (ADR-26), measured through the same two layers.
const dSignal = <T>(value: T) => {
  const s = delta.signal(value);
  return { get: s, set: (next: T) => s.set(next) };
};
const dScope = delta.createReactiveScope();
dScope.activate();
// Delta has no render-capture API until its React adapter. Through `subscribe`, a computed
// that never compares equal stands in for one.
const dMountSubscribe = (read: () => void, notify: () => void) =>
  delta
    .computed(() => {
      read();
      return {};
    })
    .subscribe(notify);
// Through `effect`: the same shape as the alien and preact adapters.
const dMount = (read: () => void, notify: () => void) => {
  let first = true;
  const stop = dScope.run(() =>
    delta.effect(() => {
      read();
      if (!first) notify();
      first = false;
    }),
  );
  delta.flushEffects(dScope);
  return stop;
};

const args = process.argv.slice(2);
// --only <name>: measure one library alone. Sharing a process makes the adapter call sites
// polymorphic for every library after the first, which V8 penalises heavily.
const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : undefined;

const everyLibrary: Library[] = [
  {
    name: 'alien',
    signal: (value) => {
      const s = alien.signal(value);
      return { get: s, set: (next) => void s(next) };
    },
    computed: (read) => ({ get: alien.computed(read) }),
    observe: (cell, listener) => alien.effect(() => listener(cell.get())),
    batch(change) {
      alien.startBatch();
      try {
        change();
      } finally {
        alien.endBatch();
      }
    },
    flush() {},
    mount(read, notify) {
      let first = true;
      return alien.effect(() => {
        read();
        if (!first) notify();
        first = false;
      });
    },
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
    batch: (change) => preact.batch(change),
    flush() {},
    mount(read, notify) {
      let first = true;
      return preact.effect(() => {
        read();
        if (!first) notify();
        first = false;
      });
    },
  },
  {
    name: 'joinbud·subscribe',
    signal: jSignal,
    computed: (read) => ({ get: joinbud.computed(read) }),
    observe: (cell, listener) =>
      (cell.get as joinbud.ReadonlySignal<never>).subscribe(listener as (value: never) => void, {
        emitInitial: true,
      }),
    batch: (change) => joinbud.batch(change),
    flush() {},
    mount: jMount,
  },
  {
    name: 'joinbud·effect',
    signal: jSignal,
    computed: (read) => ({ get: joinbud.computed(read) }),
    observe(cell, listener) {
      const stop = scope.run(() => joinbud.effect(() => listener(cell.get())));
      joinbud.flushEffects(scope);
      return stop;
    },
    batch: (change) => joinbud.batch(change),
    flush: () => joinbud.flushEffects(scope),
    mount: jMount,
  },
  {
    name: 'delta·subscribe',
    signal: dSignal,
    computed: (read) => ({ get: delta.computed(read) }),
    observe: (cell, listener) =>
      (cell.get as delta.ReadonlySignal<never>).subscribe(listener as (value: never) => void, {
        emitInitial: true,
      }),
    batch: (change) => delta.batch(change),
    flush() {},
    mount: dMountSubscribe,
  },
  {
    name: 'delta·effect',
    signal: dSignal,
    computed: (read) => ({ get: delta.computed(read) }),
    observe(cell, listener) {
      const stop = dScope.run(() => delta.effect(() => listener(cell.get())));
      delta.flushEffects(dScope);
      return stop;
    },
    batch: (change) => delta.batch(change),
    flush: () => delta.flushEffects(dScope),
    mount: dMount,
  },
];
const libraries = only ? everyLibrary.filter((lib) => lib.name === only) : everyLibrary;
if (!libraries.length) throw new Error(`--only: unknown library ${only}`);
const names = libraries.map((lib) => lib.name);

// ---------------------------------------------------------------------------------------------
// Cases. Each builds a fresh graph, returns one timed step and a checksum of what observers
// saw. Checksums must agree across libraries, so a fast wrong answer cannot win.

interface Case {
  name: string;
  unit: string;
  /** Operations per step, so rows read as time per operation. */
  ops: number;
  steps: number;
  build(lib: Library): { step(i: number): void; checksum(): number; stop(): void };
}

function write(lib: Library, cell: Required<Cell<number>>, value: number) {
  cell.set(value);
  lib.flush();
}
const stopAll = (stops: (() => void)[]) => () => {
  for (const stop of stops) stop();
};

function chainOf(lib: Library, head: Cell<number>, depth: number) {
  let tail = head;
  for (let i = 0; i < depth; i++) {
    const previous = tail;
    tail = lib.computed(() => previous.get() + 1);
  }
  return tail;
}

const cases: Case[] = [
  {
    name: 'chain 1,000 deep',
    unit: 'ns/node',
    ops: 1_000,
    steps: 50,
    build(lib) {
      const head = lib.signal(0);
      let seen = 0;
      const stop = lib.observe(chainOf(lib, head, 1_000), (v) => {
        seen = v;
      });
      return { step: (i) => write(lib, head, i), checksum: () => seen, stop };
    },
  },
  {
    name: 'fan-in 1,000 wide',
    unit: 'ns/write',
    ops: 1,
    steps: 200,
    build(lib) {
      const sources = Array.from({ length: 1_000 }, (_, i) => lib.signal(i));
      const sum = lib.computed(() => {
        let total = 0;
        for (const source of sources) total += source.get();
        return total;
      });
      let seen = 0;
      const stop = lib.observe(sum, (v) => {
        seen = v;
      });
      return {
        step: (i) => write(lib, sources[i % 1_000], -i),
        checksum: () => seen,
        stop,
      };
    },
  },
  {
    name: 'fan-out 1,000 observers',
    unit: 'ns/delivery',
    ops: 1_000,
    steps: 200,
    build(lib) {
      const source = lib.signal(0);
      let deliveries = 0;
      const stops = Array.from({ length: 1_000 }, () =>
        lib.observe(source, () => {
          deliveries++;
        }),
      );
      return {
        step: (i) => write(lib, source, i),
        checksum: () => deliveries,
        stop: stopAll(stops),
      };
    },
  },
  {
    name: 'deep: chain 50',
    unit: 'ns/write',
    ops: 1,
    steps: 2_000,
    build(lib) {
      const head = lib.signal(0);
      let seen = 0;
      const stop = lib.observe(chainOf(lib, head, 50), (v) => {
        seen = v;
      });
      return { step: (i) => write(lib, head, i), checksum: () => seen, stop };
    },
  },
  {
    name: 'broad: 50 branches',
    unit: 'ns/write',
    ops: 1,
    steps: 2_000,
    build(lib) {
      const head = lib.signal(0);
      let sum = 0;
      const stops = Array.from({ length: 50 }, (_, i) => {
        const a = lib.computed(() => head.get() + i);
        const b = lib.computed(() => a.get() + 1);
        return lib.observe(b, (v) => {
          sum += v;
        });
      });
      return {
        step: (i) => write(lib, head, i),
        checksum: () => sum,
        stop: stopAll(stops),
      };
    },
  },
  {
    name: 'diamond: width 5',
    unit: 'ns/write',
    ops: 1,
    steps: 5_000,
    build(lib) {
      const head = lib.signal(0);
      const mids = Array.from({ length: 5 }, () => lib.computed(() => head.get() + 1));
      const sum = lib.computed(() => mids.reduce((total, mid) => total + mid.get(), 0));
      let runs = 0;
      const stop = lib.observe(sum, () => {
        runs++;
      });
      return { step: (i) => write(lib, head, i), checksum: () => runs, stop };
    },
  },
  {
    name: 'triangle: 10',
    unit: 'ns/write',
    ops: 1,
    steps: 5_000,
    build(lib) {
      const head = lib.signal(0);
      const list: Cell<number>[] = [];
      let tail: Cell<number> = head;
      for (let i = 0; i < 10; i++) {
        const previous = tail;
        tail = lib.computed(() => previous.get() + 1);
        list.push(tail);
      }
      const sum = lib.computed(() => list.reduce((total, x) => total + x.get(), 0));
      let seen = 0;
      const stop = lib.observe(sum, (v) => {
        seen = v;
      });
      return { step: (i) => write(lib, head, i), checksum: () => seen, stop };
    },
  },
  {
    name: 'mux: 100 in, 100 out',
    unit: 'ns/write',
    ops: 100,
    steps: 100,
    build(lib) {
      const heads = Array.from({ length: 100 }, () => lib.signal(0));
      const mux = lib.computed(() => heads.map((h) => h.get()));
      let sum = 0;
      const stops = heads.map((_, i) => {
        const pick = lib.computed(() => mux.get()[i]);
        return lib.observe(pick, (v) => {
          sum += v;
        });
      });
      return {
        step(n) {
          for (let i = 0; i < 100; i++) {
            heads[i].set(n + i + 1);
            lib.flush();
          }
        },
        checksum: () => sum,
        stop: stopAll(stops),
      };
    },
  },
  {
    name: 'repeated reads: 30',
    unit: 'ns/write',
    ops: 1,
    steps: 2_000,
    build(lib) {
      const head = lib.signal(0);
      const c = lib.computed(() => {
        let total = 0;
        for (let i = 0; i < 30; i++) total += head.get();
        return total;
      });
      let seen = 0;
      const stop = lib.observe(c, (v) => {
        seen = v;
      });
      return { step: (i) => write(lib, head, i), checksum: () => seen, stop };
    },
  },
  {
    name: 'unstable: dynamic deps',
    unit: 'ns/write',
    ops: 1,
    steps: 2_000,
    build(lib) {
      const head = lib.signal(0);
      const double = lib.computed(() => head.get() * 2);
      const inverse = lib.computed(() => -head.get());
      const c = lib.computed(() => {
        let total = 0;
        for (let i = 0; i < 20; i++) total += head.get() % 2 ? double.get() : inverse.get();
        return total;
      });
      let seen = 0;
      const stop = lib.observe(c, (v) => {
        seen = v;
      });
      return { step: (i) => write(lib, head, i), checksum: () => seen, stop };
    },
  },
  {
    name: 'avoidable propagation',
    unit: 'ns/write',
    ops: 1,
    steps: 5_000,
    build(lib) {
      const head = lib.signal(0);
      const constant = lib.computed(() => head.get() * 0);
      let runs = 0;
      const stop = lib.observe(chainOf(lib, constant, 10), () => {
        runs++;
      });
      return { step: (i) => write(lib, head, i), checksum: () => runs, stop };
    },
  },
  {
    name: 'batch: 1,000 writes',
    unit: 'ns/write',
    ops: 1_000,
    steps: 200,
    build(lib) {
      const sources = Array.from({ length: 1_000 }, (_, i) => lib.signal(i));
      const sum = lib.computed(() => sources.reduce((total, s) => total + s.get(), 0));
      let seen = 0;
      const stop = lib.observe(sum, (v) => {
        seen = v;
      });
      return {
        step() {
          lib.batch(() => {
            for (const s of sources) s.set(s.get() + 1);
          });
          lib.flush();
        },
        checksum: () => seen,
        stop,
      };
    },
  },
  {
    name: 'cellx: 1,000 layers',
    unit: 'ns/write',
    ops: 4,
    steps: 50,
    build(lib) {
      const start = { a: lib.signal(1), b: lib.signal(2), c: lib.signal(3), d: lib.signal(4) };
      let layer: Record<'a' | 'b' | 'c' | 'd', Cell<number>> = start;
      for (let i = 0; i < 1_000; i++) {
        const m = layer;
        layer = {
          a: lib.computed(() => m.b.get()),
          b: lib.computed(() => m.a.get() - m.c.get()),
          c: lib.computed(() => m.b.get() + m.d.get()),
          d: lib.computed(() => m.c.get()),
        };
      }
      const end = layer;
      const total = lib.computed(() => end.a.get() + end.b.get() + end.c.get() + end.d.get());
      let seen = 0;
      const stop = lib.observe(total, (v) => {
        seen = v;
      });
      return {
        step(n) {
          lib.batch(() => {
            start.a.set(4 + n);
            start.b.set(3 + n);
            start.c.set(2 + n);
            start.d.set(1 + n);
          });
          lib.flush();
        },
        checksum: () => seen,
        stop,
      };
    },
  },
  {
    name: 'create: signal+computed+observer',
    unit: 'ns/set',
    ops: 1_000,
    steps: 20,
    build(lib) {
      let total = 0;
      const stops: (() => void)[] = [];
      return {
        step() {
          // Clear in place: `stop` below holds this array.
          for (const stop of stops) stop();
          stops.length = 0;
          for (let i = 0; i < 1_000; i++) {
            const s = lib.signal(i);
            const c = lib.computed(() => s.get() * 2);
            stops.push(
              lib.observe(c, (v) => {
                total += v;
              }),
            );
          }
        },
        checksum: () => total,
        stop: stopAll(stops),
      };
    },
  },
  {
    // A component tree re-rendering: each render tracks 10 reads, commits a subscription,
    // sees one write and unmounts. joinbud uses its render path, captureSignalReads.
    name: 'render churn: mount, write, unmount',
    unit: 'ns/render',
    ops: 100,
    steps: 200,
    build(lib) {
      const props = Array.from({ length: 10 }, (_, i) => lib.signal(i));
      let notified = 0;
      const read = () => {
        for (const p of props) p.get();
      };
      const notify = () => {
        notified++;
      };
      return {
        step(n) {
          for (let i = 0; i < 100; i++) {
            const stop = lib.mount(read, notify);
            props[i % 10].set(n * 100 + i + 1);
            lib.flush();
            stop();
          }
        },
        checksum: () => notified,
        stop() {},
      };
    },
  },
];

// ---------------------------------------------------------------------------------------------
// Runner: libraries interleave inside each round so drift (thermal, GC pressure) hits all.

const ROUNDS = 9;
const WARMUP = 2;

function measure(c: Case, lib: Library) {
  gc();
  const graph = c.build(lib);
  const ns = timed(() => {
    for (let i = 1; i <= c.steps; i++) graph.step(i);
  });
  const checksum = graph.checksum();
  graph.stop();
  return { perOp: ns / c.steps / c.ops, checksum };
}

// --case <text>: run only the cases whose name contains the text (for bisecting a result).
const wanted = args.includes('--case') ? (args[args.indexOf('--case') + 1] ?? '') : '';
const selected = cases.filter((c) => c.name.includes(wanted));
const results: Record<string, Record<string, { median: number; spread: number }>> = {};
for (const c of selected) {
  const samples: Record<string, number[]> = Object.fromEntries(names.map((n) => [n, []]));
  for (let round = 0; round < WARMUP + ROUNDS; round++) {
    const sums = new Map<string, number>();
    for (const lib of libraries) {
      const { perOp, checksum } = measure(c, lib);
      sums.set(lib.name, checksum);
      if (round >= WARMUP) samples[lib.name].push(perOp);
    }
    if (round === 0 && !only) {
      const expected = sums.get('alien');
      for (const [name, sum] of sums)
        assert.equal(sum, expected, `${c.name}: ${name} saw ${sum}, alien saw ${expected}`);
    }
  }
  results[c.name] = Object.fromEntries(names.map((n) => [n, summary(samples[n])]));
}

/** ns per object and bytes retained, through each library's own API with no adapter. */
let held: unknown[] = [];
function direct(make: (index: number) => unknown) {
  const count = 200_000;
  let ns = Number.POSITIVE_INFINITY;
  let bytes = 0;
  // Best of several rounds: allocation timing is dominated by collector noise otherwise.
  for (let round = 0; round < 10; round++) {
    gc();
    const before = process.memoryUsage().heapUsed;
    const kept = new Array<unknown>(count);
    const elapsed = timed(() => {
      for (let i = 0; i < count; i++) kept[i] = make(i);
    });
    gc();
    if (elapsed / count < ns) {
      ns = elapsed / count;
      bytes = (process.memoryUsage().heapUsed - before) / count;
    }
    // Keep this round alive until the next one has taken its starting heap reading.
    held = kept;
  }
  assert.equal(held.length, count);
  return `${ns.toFixed(0)} ns / ${bytes.toFixed(0)} B`;
}
const jSource = joinbud.signal(1);
const pSource = preact.signal(1);
const aSource = alien.signal(1);
const dSource = delta.signal(1);
const creation = only
  ? {}
  : {
      'signal()': {
        alien: direct((i) => alien.signal(i)),
        preact: direct((i) => preact.signal(i)),
        joinbud: direct((i) => joinbud.signal(i)),
        delta: direct((i) => delta.signal(i)),
      },
      'computed(), unread': {
        alien: direct(() => alien.computed(() => aSource() + 1)),
        preact: direct(() => preact.computed(() => pSource.value + 1)),
        joinbud: direct(() => joinbud.computed(() => jSource() + 1)),
        delta: direct(() => delta.computed(() => dSource() + 1)),
      },
      'computed() + first read': {
        alien: direct(() => {
          const c = alien.computed(() => aSource() + 1);
          c();
          return c;
        }),
        preact: direct(() => {
          const c = preact.computed(() => pSource.value + 1);
          c.value;
          return c;
        }),
        joinbud: direct(() => {
          const c = joinbud.computed(() => jSource() + 1);
          c();
          return c;
        }),
        delta: direct(() => {
          const c = delta.computed(() => dSource() + 1);
          c();
          return c;
        }),
      },
    };

// ---------------------------------------------------------------------------------------------
// Report, budget check, JSON.

const fmt = (x: number) => (x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1) : x.toFixed(2));
const ratio = (row: (typeof results)[string], name: string) => row[name].median / row.alien.median;

console.log(`\n${runtime}, ${ROUNDS} rounds after ${WARMUP} warm-up; median ±IQR/median`);
console.table(
  Object.fromEntries(
    selected.map((c) => {
      const row = results[c.name];
      return [
        `${c.name} (${c.unit})`,
        {
          ...Object.fromEntries(
            names.map((n) => [n, `${fmt(row[n].median)} ±${(row[n].spread * 100).toFixed(0)}%`]),
          ),
          ...(only
            ? {}
            : {
                'subscribe/alien': `${ratio(row, 'joinbud·subscribe').toFixed(2)}x`,
                'effect/alien': `${ratio(row, 'joinbud·effect').toFixed(2)}x`,
                'delta/alien': `${ratio(row, 'delta·subscribe').toFixed(2)}x`,
                'delta·effect/alien': `${ratio(row, 'delta·effect').toFixed(2)}x`,
              }),
        },
      ];
    }),
  ),
);
console.table(creation);

const jsonAt = args.indexOf('--json');
if (jsonAt !== -1) {
  const path = args[jsonAt + 1];
  if (!path) throw new Error('--json needs a path');
  writeFileSync(
    path,
    `${JSON.stringify({ runtime, rounds: ROUNDS, warmup: WARMUP, results, creation }, null, 2)}\n`,
  );
}

if (args.includes('--check') && !only && !wanted) {
  // Budgets are ratios against alien, measured in the same process, so machine speed cancels.
  // They sit well above today's ratios: they catch regressions, not noise.
  // One section per engine: V8 and JavaScriptCore rank the same code differently.
  const budget: Record<string, { subscribe: number; effect: number }> = JSON.parse(
    readFileSync(new URL('./signals-compare.budget.json', import.meta.url), 'utf8'),
  )[bun ? 'bun' : 'node'];
  const failures: string[] = [];
  for (const c of cases) {
    const limit = budget[c.name];
    if (!limit) {
      failures.push(`${c.name}: no budget in signals-compare.budget.json`);
      continue;
    }
    const row = results[c.name];
    for (const [layer, name] of [
      ['subscribe', 'joinbud·subscribe'],
      ['effect', 'joinbud·effect'],
    ] as const) {
      const actual = ratio(row, name);
      if (actual > limit[layer])
        failures.push(`${c.name}: ${layer} ${actual.toFixed(2)}x alien > budget ${limit[layer]}x`);
    }
  }
  if (failures.length) {
    console.error(`\nSignal budget exceeded:\n  ${failures.join('\n  ')}`);
    process.exit(1);
  }
  console.log('\nAll signal ratios within budget.');
}
