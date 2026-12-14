/** Create a signal, read and write it, and observe its changes. */
import assert from 'node:assert/strict';
import { type ReadonlySignal, signal } from '@joinbud/signals';

// #region basics
// A signal holds one value. Call it to read the value.
const count = signal(0);
console.log(count()); // 0

// `set` replaces the value; `update` derives it from the previous one.
count.set(5);
count.update((n) => n + 1);
console.log(count()); // 6
// #endregion

// #region readonly
// Keep the writable signal private to the module that owns the state,
// and hand out a read-only view. It can be read and observed, not written.
export const currentCount: ReadonlySignal<number> = count.asReadonly();
// #endregion

// #region subscribe
// Outside React, subscribe to receive each new value.
const stop = currentCount.subscribe((value) => console.log('count is now', value));

count.set(7); // logs "count is now 7"
count.set(7); // same value: nobody is notified
stop(); // unsubscribe; later writes are not delivered
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
const seen: number[] = [];
const unsubscribe = currentCount.subscribe((value) => seen.push(value), { emitInitial: true });
count.set(8);
count.set(8);
unsubscribe();
count.set(9);
assert.deepEqual(seen, [7, 8]);
assert.equal(currentCount(), 9);
assert.equal('set' in currentCount, false);
