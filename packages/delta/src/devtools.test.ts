import { expect, test } from 'bun:test';
import { graph, inspect, label, trace, whyUpdated } from './devtools';
import { computed, createReactiveScope, effect, flushEffects, signal } from './index';

test('§12 devtools: inspect reads graph state without evaluating; trace is bounded and opt-in for values', () => {
  const price = signal(100);
  let runs = 0;
  const doubled = computed(() => {
    runs++;
    if (price() < 0) throw new Error('negative');
    return price() * 2;
  });
  expect(inspect(price)).toEqual({
    kind: 'signal',
    version: 0,
    subscribers: 0,
    dependencies: 0,
    observed: false,
    stale: false,
    failed: false,
  });
  expect(inspect(doubled)).toMatchObject({ kind: 'computed', dependencies: 0, stale: true });
  expect(runs).toBe(0);
  const log = trace(doubled, 'doubled', { limit: 2 });
  // A computed that has just gained its first subscriber is checked once on its next read.
  expect(inspect(doubled)).toMatchObject({
    observed: true,
    subscribers: 1,
    dependencies: 1,
    stale: true,
  });
  doubled();
  expect(inspect(doubled).stale).toBe(false);
  expect(inspect(price).subscribers).toBe(1);
  price.set(1);
  price.set(2);
  price.set(3);
  expect(log.entries.map((entry) => entry.label)).toEqual(['doubled', 'doubled']);
  expect(log.entries.every((entry) => !('value' in entry))).toBe(true);
  expect(inspect(doubled).version).toBe(log.entries[1]?.version);
  log.stop();
  expect(inspect(doubled).observed).toBe(false);
  price.set(-1);
  expect(inspect(doubled).stale).toBe(true);
  expect(() => doubled()).toThrow('negative');
  expect(inspect(doubled).failed).toBe(true);
  const valued = trace(price, 'price', { values: true });
  price.set(9);
  expect(valued.entries).toEqual([{ label: 'price', version: inspect(price).version, value: 9 }]);
  valued.stop();
});

test('§12 devtools: graph walks everything connected to the roots, without evaluating', () => {
  const price = label(signal(100), 'price');
  const quantity = label(signal(2), 'quantity');
  const subtotal = computed(function subtotal() {
    return price() * quantity();
  });
  const tax = label(
    computed(() => subtotal() / 10),
    'tax',
  );
  const unrelated = signal(0);
  const stop = tax.subscribe(() => {});
  const scope = createReactiveScope();
  scope.activate();
  scope.run(() => effect(() => void subtotal()));
  flushEffects(scope);
  const entries = graph([price]);
  const byId = new Map(entries.map((entry) => [entry.id.replace(/#\d+$/, ''), entry]));
  expect([...byId.keys()].sort()).toEqual([
    'effect',
    'listener',
    'price',
    'quantity',
    'subtotal',
    'tax',
  ]);
  expect(byId.get('subtotal')?.dependencies).toEqual(['price', 'quantity']);
  expect(byId.get('tax')?.dependencies.map((id) => id.replace(/#\d+$/, ''))).toEqual(['subtotal']);
  expect(byId.get('price')?.subscribers.map((id) => id.replace(/#\d+$/, ''))).toEqual(['subtotal']);
  expect(graph([unrelated])).toHaveLength(1);
  expect(graph([price], 2)).toHaveLength(2);
  stop();
  scope.dispose();
});

test('§12 devtools: whyUpdated names the sources and computeds behind each change', () => {
  const price = label(signal(100), 'price');
  const quantity = label(signal(2), 'quantity');
  const discount = label(signal(0), 'discount');
  const subtotal = label(
    computed(() => price() * quantity()),
    'subtotal',
  );
  const total = label(
    computed(() => subtotal() - discount()),
    'total',
  );
  const reasons: string[][] = [];
  const stop = whyUpdated(total, (reason) => reasons.push([...reason.changed]));
  quantity.set(3);
  discount.set(10);
  price.set(100);
  stop();
  price.set(1);
  expect(reasons).toEqual([['quantity', 'subtotal'], ['discount']]);
});
