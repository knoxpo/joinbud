// T-02 / B-11: would a compiler-emitted static plan beat the dynamic runtime by 1.5-3x?
//
// This measures two hand-written plans against ordinary `computed`:
//   fixed([deps], () => a() * b())            dependencies fixed at creation, no tracking
//   fixed([deps], (a, b) => a * b, true)      and values passed in, no signal calls
//
// The kernel support is NOT in the package. To reproduce, from the repository root:
//   git apply benchmarks/delta/static-plan/kernel-prototype.patch
//   add `fixed,` to the graph.js exports in packages/delta/src/index.ts
//   bun run --cwd packages/delta build
//   node benchmarks/delta/static-plan/measure.mjs ; bun benchmarks/delta/static-plan/measure.mjs
//   git checkout packages/delta/src
//
// Result of 21 December 2026 (Apple M1 Max) is recorded in ADR-32: 1.08x to 1.47x.
import { computed, fixed, signal } from '../../../packages/delta/dist/index.js';

const med = (f) => {
  const t = [];
  for (let r = 0; r < 21; r++) t.push(f());
  return t.sort((a, b) => a - b)[10];
};
function bench(name, build, steps = 200000) {
  const out = {};
  for (const mode of ['dynamic', 'fixed', 'dynamic', 'fixed']) {
    const { write, read } = build(mode === 'fixed');
    for (let i = 0; i < 20000; i++) {
      write(i);
      read();
    }
    out[mode] = med(() => {
      const s = process.hrtime.bigint();
      let x = 0;
      for (let i = 0; i < steps; i++) {
        write(i);
        x += read();
      }
      const elapsed = Number(process.hrtime.bigint() - s) / steps;
      // Keep the reads observable so the loop cannot be optimised away.
      globalThis.deltaSink = x;
      return elapsed;
    });
  }
  console.log(
    name.padEnd(46),
    'dynamic',
    out.dynamic.toFixed(1),
    'ns  fixed',
    out.fixed.toFixed(1),
    'ns  speedup',
    `${(out.dynamic / out.fixed).toFixed(2)}x`,
  );
}
bench('ARGS price * quantity, unobserved', (f) => {
  const p = signal(1),
    q = signal(5);
  const c = f ? fixed([p, q], (a, b) => a * b, true) : computed(() => p() * q());
  return { write: (i) => p.set(i), read: c };
});
bench('ARGS price * quantity, subscribed', (f) => {
  const p = signal(1),
    q = signal(5);
  const c = f ? fixed([p, q], (a, b) => a * b, true) : computed(() => p() * q());
  let seen = 0;
  c.subscribe((v) => {
    seen = v;
  });
  return { write: (i) => p.set(i), read: () => seen };
});
bench('ARGS invoice: base, tax, total, subscribed', (f) => {
  const sub = signal(100),
    disc = signal(0),
    rate = signal(1800);
  const base = f ? fixed([sub, disc], (a, b) => a - b, true) : computed(() => sub() - disc());
  const tax = f
    ? fixed([base, rate], (a, b) => Math.round((a * b) / 10000), true)
    : computed(() => Math.round((base() * rate()) / 10000));
  const total = f ? fixed([base, tax], (a, b) => a + b, true) : computed(() => base() + tax());
  let seen = 0;
  total.subscribe((v) => {
    seen = v;
  });
  return { write: (i) => sub.set(i), read: () => seen };
});
bench(
  'ARGS chain of 50, subscribed',
  (f) => {
    const h = signal(0);
    let t = h;
    for (let i = 0; i < 50; i++) {
      const p = t;
      t = f ? fixed([p], (a) => a + 1, true) : computed(() => p() + 1);
    }
    let seen = 0;
    t.subscribe((v) => {
      seen = v;
    });
    return { write: (i) => h.set(i), read: () => seen };
  },
  20000,
);
