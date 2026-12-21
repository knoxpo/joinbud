import { expect, test } from 'bun:test';
import { computed as ngComputed, Injector, runInInjectionContext } from '@angular/core';
import { batch, computed, signal } from '@joinbud/delta';
import { collection } from '@joinbud/delta/collections';
import { toAngularSignal } from './index.ts';

const context = () => Injector.create({ providers: [] }) as Injector & { destroy(): void };

test('A-44: an Angular signal follows a Delta signal and stops with its injector', () => {
  const injector = context();
  const count = signal(1);
  const bridged = runInInjectionContext(injector, () => toAngularSignal(count));
  let runs = 0;
  const doubled = ngComputed(() => {
    runs++;
    return bridged() * 2;
  });
  expect(doubled()).toBe(2);
  count.set(5);
  expect(doubled()).toBe(10);
  // An equal value changes nothing downstream.
  count.set(5);
  expect(doubled()).toBe(10);
  expect(runs).toBe(2);
  // A batch is one change.
  batch(() => {
    count.set(6);
    count.set(7);
  });
  expect(doubled()).toBe(14);
  expect(runs).toBe(3);
  injector.destroy();
  count.set(100);
  expect(bridged()).toBe(7);
});

test('A-44: collection aggregates bridge; a failing computed rethrows and recovers', () => {
  const injector = context();
  const items = collection({ key: (row: { id: string; quantity: number }) => row.id });
  const total = items.sum((row) => row.quantity);
  const guarded = computed(() => {
    if (total() > 10) throw new Error('too many');
    return total();
  });
  const ngTotal = toAngularSignal(total, { injector });
  const ngGuarded = toAngularSignal(guarded, { injector });
  items.insert({ id: 'A', quantity: 4 });
  expect([ngTotal(), ngGuarded()]).toEqual([4, 4]);
  items.insert({ id: 'B', quantity: 40 });
  expect(ngTotal()).toBe(44);
  expect(() => ngGuarded()).toThrow('too many');
  items.remove('B');
  expect(ngGuarded()).toBe(4);
  injector.destroy();
  expect(() => toAngularSignal(total)).toThrow();
});
