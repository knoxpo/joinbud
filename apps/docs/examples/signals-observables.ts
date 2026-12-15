/** Turn a price feed Observable into a signal with a status, and expose a signal as an Observable. */
import assert from 'node:assert/strict';
import { type Observable, type Observer, toObservable, toSignal } from '@joinbud/interop';
import { createReactiveScope, signal } from '@joinbud/signals';

// #region to-signal
// Any object with `subscribe(observer)` works, including RxJS Observables.
const listeners = new Set<Observer<number>>();
const feed: Observable<number> = {
  subscribe(observer) {
    listeners.add(observer);
    return { unsubscribe: () => listeners.delete(observer) };
  },
};

const owner = createReactiveScope();
const price = toSignal(feed, { owner, initialValue: 0 });

price.status(); // 'idle': nothing subscribes until the owner is active
owner.activate(); // subscribes to the feed; status is 'active'
// #endregion

// #region status
for (const listener of listeners) listener.next(101);
price(); // 101

// After the stream completes or fails, the last value stays readable.
for (const listener of listeners) listener.complete?.();
price.status(); // 'complete'
price(); // still 101
// #endregion

// #region to-observable
const temperature = signal(21);
const sensors = createReactiveScope();

// Emits the current value when the owner activates, then each settled change.
const readings = toObservable(temperature, { owner: sensors });
const subscription = readings.subscribe({
  next: (value) => console.log('reading', value),
  complete: () => console.log('sensors closed'),
});

sensors.activate(); // logs "reading 21"
temperature.set(23); // logs "reading 23"
sensors.dispose(); // logs "sensors closed"
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
assert.equal(price(), 101);
assert.equal(price.status(), 'complete');
owner.deactivate();
assert.equal(price.status(), 'idle');
assert.equal(listeners.size, 0);
owner.activate();
for (const listener of listeners) listener.error?.(new Error('Feed lost'));
assert.equal(price.status(), 'error');
assert.equal((price.error() as Error).message, 'Feed lost');
assert.equal(price(), 101);
owner.dispose();
assert.equal(price.status(), 'disposed');
subscription.unsubscribe();

const emitted: number[] = [];
let completed = false;
const scope = createReactiveScope();
toObservable(temperature, { owner: scope }).subscribe({
  next: (value) => emitted.push(value),
  complete: () => {
    completed = true;
  },
});
assert.deepEqual(emitted, []);
scope.activate();
temperature.set(24);
scope.deactivate();
temperature.set(25); // paused: not delivered
scope.activate(); // emits the current value again
scope.dispose();
assert.deepEqual(emitted, [23, 24, 25]);
assert.equal(completed, true);
