// Test support: a seeded generator and a reference evaluator that caches nothing. Every
// optimised path in the kernel is compared with this recompute-on-read model.

/** Deterministic generator (mulberry32); the same seed gives the same sequence everywhere. */
export function random(seed: number): (bound: number) => number {
  let state = seed >>> 0;
  return (bound) => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) % bound;
  };
}

/** How one derived node of a generated graph reads the nodes before it. */
export interface DeriveSpec {
  picks: number[];
  mod: number;
}

/** A generated graph: source count and one rule per derived node. Plain data, so serialisable. */
export interface GraphSpec {
  sources: number;
  derived: DeriveSpec[];
}

/** Generate a graph whose derived nodes read a data-dependent subset in a data-dependent order. */
export function graphSpec(rnd: (bound: number) => number): GraphSpec {
  const sources = 2 + rnd(5);
  const derived = Array.from({ length: 1 + rnd(12) }, (_, index) => ({
    picks: Array.from({ length: 1 + rnd(4) }, () => rnd(sources + index)),
    mod: 2 + rnd(3),
  }));
  return { sources, derived };
}

/**
 * The derivation rule, over any way of reading node `index`. The first pick's parity chooses
 * the read order and a multiple of `mod` ends the reads early, so dependencies change with data.
 */
export function derive(spec: DeriveSpec, read: (index: number) => number): number {
  const order = read(spec.picks[0] as number) % 2 ? spec.picks.toReversed() : spec.picks;
  let total = 0;
  for (const pick of order) {
    const value = read(pick);
    total += value;
    if (value % spec.mod === 0) break;
  }
  return total;
}

/** Reference evaluation: recompute node `index` from the source values, caching nothing. */
export function reference(spec: GraphSpec, values: readonly number[], index: number): number {
  const read = (at: number): number =>
    at < spec.sources
      ? (values[at] as number)
      : derive(spec.derived[at - spec.sources] as DeriveSpec, read);
  return read(index);
}
