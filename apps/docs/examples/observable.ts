/** Convert between signals and Observables, including native RxJS Observables. */
import assert from 'node:assert/strict';
import { toObservable, toSignal } from '@joinbud/interop';
import { toRxObservable } from '@joinbud/interop/rxjs';
import { createReactiveScope, signal } from '@joinbud/signals';

// #region convert
// Subscriptions belong to an owner scope and end when it is disposed.
const owner = createReactiveScope();
const temperature = signal(21);

// Signal → Observable: emits each settled value.
const readings = toObservable(temperature, { owner });

// Observable → signal: holds the latest value, starting from initialValue.
const latest = toSignal(readings, { owner, initialValue: 0 });

// Signal → RxJS Observable, for use with RxJS operators.
const subscription = toRxObservable(latest, { owner }).subscribe((value) =>
  console.log('reading', value),
);
// #endregion

// Verification: CI runs this file, so the snippet above cannot drift from the API.
const emitted: number[] = [];
let completed = false;
toRxObservable(latest, { owner }).subscribe({
  next: (value) => emitted.push(value),
  complete: () => {
    completed = true;
  },
});
owner.activate();
temperature.set(23);
owner.dispose();
subscription.unsubscribe();
assert.deepEqual(emitted, [21, 23]);
assert.equal(completed, true);
