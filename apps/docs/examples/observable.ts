/** Observe settled signal snapshots through structural and native RxJS adapters. */
import assert from 'node:assert/strict';
import { toObservable, toSignal } from '@joinbud/interop';
import { toRxObservable } from '@joinbud/interop/rxjs';
import { createReactiveScope, signal } from '@joinbud/signals';

const owner = createReactiveScope(),
  counter = signal(2);
const stream = toObservable(counter, { owner });
const last = toSignal(stream, { owner, initialValue: 0 });
const emitted: number[] = [];
let completed = false;
toRxObservable(last, { owner }).subscribe({
  next: (value) => emitted.push(value),
  complete: () => {
    completed = true;
  },
});
owner.activate();
counter.set(3);
owner.dispose();
assert.deepEqual(emitted, [2, 3]);
assert.equal(completed, true);
