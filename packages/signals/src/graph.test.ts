import { expect, test } from 'bun:test';
import {
  batch,
  captureSignalReads,
  combine,
  computed,
  linkedSignal,
  mergeSignals,
  type ReadonlySignal,
  select,
  signal,
  untracked,
} from './index';

test('A-07 changes dynamic edges and never captures peek or untracked reads', () => {
  const left = signal(1),
    right = signal(10),
    chooseLeft = signal(true),
    extra = signal(0);
  let reads = 0;
  const current = computed(() => {
    reads++;
    return (chooseLeft() ? left() : right()) + untracked(() => extra()) + extra.peek();
  });
  expect(reads).toBe(0);
  const values: number[] = [];
  const stop = current.subscribe((value) => values.push(value), { emitInitial: true });
  expect(current()).toBe(1);
  expect(reads).toBe(1);
  right.set(20);
  extra.set(2);
  expect(reads).toBe(1);
  chooseLeft.set(false);
  left.set(4);
  expect(current()).toBe(24);
  expect(reads).toBe(2);
  stop();
  right.set(30);
  expect(reads).toBe(2);
  expect(current()).toBe(34);
  expect(values).toEqual([1, 24]);
});

test('A-08 a diamond publishes one coherent result; selection suppresses equivalent outputs', () => {
  const input = signal(1);
  const double = computed(() => input() * 2);
  const triple = computed(() => input() * 3);
  const sum = computed(() => double() + triple());
  const parity = select(
    sum,
    (value) => ({ odd: value % 2 === 1 }),
    (a, b) => a.odd === b.odd,
  );
  const first = parity();
  const sums: number[] = [],
    seen: boolean[] = [];
  const stopSum = sum.subscribe((value) => sums.push(value));
  const stopParity = parity.subscribe((value) => seen.push(value.odd));
  input.set(3);
  expect(parity()).toBe(first);
  input.set(4);
  expect(sums).toEqual([15, 20]);
  expect(seen).toEqual([false]);
  stopParity();
  stopSum();
});

test('A-09 nested batches preserve writes and restore notifications after throw', () => {
  const count = signal(0);
  const current = computed(() => count() * 2);
  const seen: number[] = [];
  const stop = current.subscribe((value) => seen.push(value));
  expect(() =>
    batch(() => {
      count.set(1);
      batch(() => {
        count.set(2);
        expect(current()).toBe(4);
      });
      expect(seen).toEqual([]);
      throw Error('cancel work');
    }),
  ).toThrow('cancel work');
  expect(seen).toEqual([4]);
  expect(
    batch(() => {
      count.set(3);
      count.set(2);
      return current();
    }),
  ).toBe(4);
  expect(seen).toEqual([4]);
  count.set(7);
  expect(seen).toEqual([4, 14]);
  stop();
});

test('cached exceptions retry on changed inputs and named cycles include their path', () => {
  const value = signal(0);
  let reads = 0;
  const unreliable = computed(() => {
    reads++;
    if (value() === 1) throw Error('input unavailable');
    return value();
  });
  const seen: number[] = [];
  const stop = unreliable.subscribe((n) => seen.push(n));
  expect(() => value.set(1)).toThrow('input unavailable');
  expect(() => unreliable()).toThrow('input unavailable');
  expect(reads).toBe(2);
  value.set(2);
  expect(seen).toEqual([2]);
  const gate = signal(true);
  const outer: ReadonlySignal<number> = computed(function outer() {
    return gate() ? inner() : 8;
  });
  const inner = computed(function innerNode() {
    return outer();
  });
  expect(() => outer()).toThrow('outer -> innerNode -> outer');
  gate.set(false);
  expect(outer()).toBe(8);
  expect(inner()).toBe(8);
  stop();
});

test('observer failures settle other jobs and unsubscribe cancels pending work', () => {
  const x = signal(0);
  const seen: number[] = [];
  const stopThrowing = x.subscribe(() => {
    throw Error('observer failed');
  });
  const stop = x.subscribe((n) => seen.push(n));
  const cancel = x.subscribe((n) => seen.push(-n));
  expect(() =>
    batch(() => {
      x.set(1);
      cancel();
      throw Error('batch failed');
    }),
  ).toThrow(AggregateError);
  expect(seen).toEqual([1]);
  stopThrowing();
  x.set(2);
  expect(seen).toEqual([1, 2]);
  stop();
});

test('a linked selection preserves a valid manual choice and resets on a relevant source change', () => {
  const choices = signal(['IN', 'GB']);
  const noise = signal(0);
  const previous: string[] = [];
  const selected = linkedSignal<string[], string>({
    source: choices,
    computation(next, prior) {
      noise();
      if (prior) previous.push(`${prior.source.join(',')}=${prior.value}`);
      return prior && next.includes(prior.value) ? prior.value : next[0];
    },
  });
  const seen: string[] = [];
  const stop = selected.subscribe((n) => seen.push(n));
  selected.set('GB');
  noise.set(1);
  expect(selected()).toBe('GB');
  choices.set(['US', 'GB']);
  expect(selected()).toBe('GB');
  choices.set(['DE']);
  expect(selected()).toBe('DE');
  expect(seen).toEqual(['GB', 'DE']);
  expect(previous).toEqual(['IN,GB=GB', 'US,GB=GB']);
  stop();
});

test('combine and merge retain snapshots across a settled batch and map typed values', () => {
  const count = signal(1),
    label = signal('a');
  const tuple = combine([count, label]);
  const record = mergeSignals({ count, label });
  const format = combine([count, label], ([n, text]) => text.repeat(n));
  const initial = record(),
    initialTuple = tuple();
  batch(() => {
    count.set(2);
    count.set(1);
  });
  expect(record()).toBe(initial);
  expect(tuple()).toBe(initialTuple);
  batch(() => {
    count.set(2);
    label.set('b');
  });
  expect(tuple()).toEqual([2, 'b']);
  expect(record()).toEqual({ count: 2, label: 'b' });
  expect(format()).toBe('bb');
});

test('computations reject writes and thenables without losing the outer collector', () => {
  const x = signal(0);
  const bad = computed(() => x.set(3));
  expect(() => bad()).toThrow('write during');
  expect(x()).toBe(0);
  expect(() => computed(async () => 1)()).toThrow('synchronous');
  expect(() => batch(async () => x.set(2))).toThrow('synchronous');
  expect(x()).toBe(2);
  const y = signal(0, {
    equal: () => {
      x.set(5);
      return false;
    },
  });
  expect(() => y.set(1)).toThrow('comparison');
  expect(x()).toBe(2);
  const safe = computed(() => {
    try {
      bad();
    } catch {
      return x();
    }
    return -1;
  });
  expect(safe()).toBe(2);
  x.set(4);
  expect(safe()).toBe(4);
});

test('a computed first observed after its input changed is revalidated', () => {
  const a = signal(0);
  const inner = computed(() => a());
  const outer = computed(() => inner() + 1);
  const capture = captureSignalReads(() => outer());
  expect(capture.value).toBe(1);
  // Write between render and commit: no reverse edges exist yet.
  a.set(1);
  let notified = 0;
  const release = capture.subscribe(() => notified++);
  expect(capture.isCurrent()).toBe(false);
  expect(inner()).toBe(1);
  expect(outer()).toBe(2);
  expect(notified).toBe(1);
  release();
});

test('a capture subscribes when its subscribe is called detached, as React does', () => {
  const a = signal(0);
  const { subscribe } = captureSignalReads(() => a());
  let notified = 0;
  const release = subscribe(() => notified++);
  a.set(1);
  expect(notified).toBe(1);
  release();
  a.set(2);
  expect(notified).toBe(1);
});
