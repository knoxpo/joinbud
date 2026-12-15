import { expect, test } from 'bun:test';
import { computed } from '@joinbud/signals';
import { reactiveMap, reactiveSet, store } from '@joinbud/store';

test('structured patches retain unrelated objects and a batched action publishes one selected value', () => {
  interface Model {
    count: number;
    settings: { label: string };
  }
  const settings = { label: 'total' },
    s = store<Model>({ count: 1, settings }),
    values: number[] = [];
  s.select((state) => state.count).subscribe((v) => values.push(v));
  s.action(() => {
    s.patch({ count: 2 });
    s.patch((old) => ({ count: old.count + 1 }));
  });
  expect(s.state().settings).toBe(settings);
  expect(values).toEqual([3]);
  const before = s.state();
  s.patch({ count: 3 });
  expect(s.state()).toBe(before);
  expect(Object.isFrozen(s.state())).toBe(true);
});
test('per-key map values, membership, size, key order and entries update independently', () => {
  const m = reactiveMap([
    ['A', 1],
    ['B', 2],
  ]);
  let bReads = 0,
    membershipReads = 0;
  const b = computed(() => {
      bReads++;
      return m.get('B');
    }),
    has = computed(() => {
      membershipReads++;
      return m.has('A');
    });
  b.subscribe(() => {});
  has.subscribe(() => {});
  const keys = m.keys(),
    entries = m.entries(),
    sizes: number[] = [];
  m.size.subscribe((n) => sizes.push(n));
  m.set('A', 3);
  expect(bReads).toBe(1);
  expect(membershipReads).toBe(1);
  expect(m.keys()).toBe(keys);
  expect(m.entries()).not.toBe(entries);
  m.delete('A');
  expect(has()).toBe(false);
  m.set('A', 0);
  expect(m.keys()).toEqual(['B', 'A']);
  m.clear();
  expect(m.size()).toBe(0);
  expect(sizes).toEqual([1, 2, 0]);
  expect(b()).toBeUndefined();
});
test('set membership is independent of unrelated members and preserves insertion order', () => {
  const set = reactiveSet([2, 1]);
  const seen: boolean[] = [];
  computed(() => set.has(2)).subscribe((v) => seen.push(v));
  set.add(3);
  set.add(2);
  expect(set.values()).toEqual([2, 1, 3]);
  set.delete(2);
  set.add(2);
  set.clear();
  expect(seen).toEqual([false, true, false]);
  expect(set.size()).toBe(0);
});

test('absent keys retain nothing and still react when the key appears', () => {
  const set = reactiveSet<object>();
  const key = {};
  const seen: boolean[] = [];
  const stop = computed(() => set.has(key)).subscribe((v) => seen.push(v), { emitInitial: true });
  set.add({});
  set.add(key);
  set.delete(key);
  set.add(key);
  stop();
  expect(seen).toEqual([false, true, false, true]);

  const probes = reactiveSet<object>();
  const refs = Array.from({ length: 200 }, () => {
    const probe = {};
    probes.has(probe);
    probes.add(probe);
    probes.delete(probe);
    return new WeakRef(probe);
  });
  Bun.gc(true);
  expect(refs.filter((ref) => ref.deref()).length).toBeLessThan(20);
});
