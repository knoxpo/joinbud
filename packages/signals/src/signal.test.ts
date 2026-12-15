import { expect, test } from 'bun:test';
import { signal } from './index';

test('independent subscriptions, stable readonly view and equality', () => {
  const count = signal(1);
  const seen: number[] = [];
  const record = (n: number) => seen.push(n);
  const stop = count.subscribe(record, { emitInitial: true });
  const again = count.asReadonly().subscribe(record);
  expect(count.asReadonly()).toBe(count.asReadonly());
  expect('set' in count.asReadonly()).toBe(false);
  count.set(1);
  count.update((n) => n + 1);
  stop();
  stop();
  count.set(3);
  again();
  expect(count()).toBe(count.peek());
  expect(seen).toEqual([1, 2, 2, 3]);
});
test('rejects equivalent replacements and removes a failed initial subscription', () => {
  const state = signal({ id: 1 }, { equal: (a, b) => a.id === b.id });
  const initial = state();
  state.set({ id: 1 });
  expect(state.peek()).toBe(initial);
  expect(() =>
    state.subscribe(
      () => {
        throw Error('initial');
      },
      { emitInitial: true },
    ),
  ).toThrow('initial');
  state.set({ id: 2 });
});

test('set and the read call work detached; other methods are called on the signal', () => {
  const count = signal(0);
  const { set } = count;
  const read = count;
  set(2);
  [3, 4].forEach(count.set);
  expect(read()).toBe(4);
  expect(count.peek()).toBe(4);
  count.update((n) => n + 1);
  expect(count.asReadonly()()).toBe(5);
});
