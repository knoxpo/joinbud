/** Observe signal updates and release a subscription. */
import assert from 'node:assert/strict';
import {
  type ReadonlySignal,
  type SignalOptions,
  type SubscribeOptions,
  signal,
  type WritableSignal,
} from '@joinbud/signals';

const options: SignalOptions<number> = { equal: Object.is };
const count: WritableSignal<number> = signal(0, options);
const observed: ReadonlySignal<number> = count.asReadonly();
const values: number[] = [];
const subscription: SubscribeOptions = { emitInitial: true };
const unsubscribe = observed.subscribe((value) => values.push(value), subscription);

count.set(1);
count.update((value) => value + 1);
assert.equal(observed(), 2);
assert.equal(observed.peek(), 2);
assert.deepEqual(values, [0, 1, 2]);

unsubscribe();
count.set(3);
assert.deepEqual(values, [0, 1, 2]);
