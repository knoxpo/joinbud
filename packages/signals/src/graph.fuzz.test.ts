import { expect, test } from 'bun:test';
import { batch, computed, type ReadonlySignal, signal } from './index';

// Random graphs whose computeds read a data-dependent subset of earlier nodes, in a
// data-dependent order, under subscribe/unsubscribe churn. Every delivered value is checked
// against a direct recomputation, every observer list against its links, and every node must
// hold no observer edges once all subscriptions stop.

// Observer list of a signal's node, read through the private node symbol.
interface Edge {
  prev: Edge | undefined;
  next: Edge | undefined;
  linked: boolean;
}
interface List {
  head: Edge | undefined;
  tail: Edge | undefined;
  count: number;
}
function listOf(node: ReadonlySignal<number>): List {
  const key = Object.getOwnPropertySymbols(node).find((k) => k.description === 'joinbud.node');
  if (!key) throw new Error('signal has no node');
  return (node as unknown as Record<symbol, List>)[key];
}
function checkList(list: List) {
  let size = 0;
  let previous: Edge | undefined;
  for (let edge = list.head; edge; edge = edge.next) {
    expect(edge.linked).toBe(true);
    expect(edge.prev).toBe(previous);
    previous = edge;
    size++;
  }
  expect(list.tail).toBe(previous);
  expect(list.count).toBe(size);
}

test('random dynamic graphs deliver correct values and release every edge', () => {
  let seed = 1;
  const rnd = (n: number) => {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    return (seed >>> 15) % n;
  };
  let delivered = 0;
  for (let trial = 0; trial < 400; trial++) {
    seed = trial + 1;
    const sourceCount = 2 + rnd(5);
    const derivedCount = 1 + rnd(12);
    const values = Array.from({ length: sourceCount }, () => rnd(10));
    const sources = values.map((value) => signal(value));
    const specs = Array.from({ length: derivedCount }, (_, i) => ({
      picks: Array.from({ length: 1 + rnd(4) }, () => rnd(sourceCount + i)),
      mod: 2 + rnd(3),
    }));
    // The same rule over plain numbers and over signals: the first pick's parity picks the
    // read order, and a multiple of `mod` ends the reads early.
    const derive = (read: (index: number) => number, i: number) => {
      const { picks, mod } = specs[i];
      const order = read(picks[0]) % 2 ? picks.toReversed() : picks;
      let total = 0;
      for (const pick of order) {
        const value = read(pick);
        total += value;
        if (value % mod === 0) break;
      }
      return total;
    };
    const nodes: ReadonlySignal<number>[] = [...sources];
    for (let i = 0; i < derivedCount; i++) nodes.push(computed(() => derive((p) => nodes[p](), i)));
    const expected = () => {
      const all = [...values];
      for (let i = 0; i < derivedCount; i++) all.push(derive((p) => all[p], i));
      return all;
    };
    const write = () => {
      const i = rnd(sourceCount);
      values[i] = rnd(10);
      sources[i].set(values[i]);
    };

    const subscriptions = new Map<number, { stop: () => void; last: number }>();
    for (let step = 0; step < 30; step++) {
      const op = rnd(4);
      if (op === 0) {
        const k = sourceCount + rnd(derivedCount);
        if (!subscriptions.has(k)) {
          const entry = { stop: () => {}, last: Number.NaN };
          entry.stop = nodes[k].subscribe(
            (value) => {
              entry.last = value;
            },
            { emitInitial: true },
          );
          subscriptions.set(k, entry);
        }
      } else if (op === 1 && subscriptions.size) {
        const k = [...subscriptions.keys()][rnd(subscriptions.size)];
        const entry = subscriptions.get(k);
        entry?.stop();
        entry?.stop(); // a second stop must be harmless
        subscriptions.delete(k);
      } else if (op === 2) {
        batch(() => {
          for (let w = 1 + rnd(3); w > 0; w--) write();
        });
      } else {
        write();
      }
      const all = expected();
      for (const [k, entry] of subscriptions) {
        expect(entry.last).toBe(all[k]);
        delivered++;
      }
      for (const node of nodes) checkList(listOf(node));
    }
    for (const entry of subscriptions.values()) entry.stop();
    for (const node of nodes) expect(listOf(node).count).toBe(0);
  }
  expect(delivered).toBeGreaterThan(1_000);
});
