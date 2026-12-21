/** Read, write, subscribe and derive with JoinBud Delta signals and computed values. */
import assert from 'node:assert/strict';
import { batch, computed, signal, untracked } from '@joinbud/delta';

// #region signal
const count = signal(0);
count.set(1); // replace the value
count.update((n) => n + 1); // replace it with a function of the current value
console.log(count()); // 2: a tracked read
console.log(count.peek()); // 2: the same value, without becoming a dependency

// Hand out a read-only view; it has no `set` or `update`.
const readOnlyCount = count.asReadonly();
// #endregion

// #region subscribe
const delivered: number[] = [];
const stopListening = count.subscribe((value) => delivered.push(value), { emitInitial: true });
count.set(3);
batch(() => {
  count.set(4);
  count.set(5); // listeners hear once, after the batch, with the last value
});
stopListening();
count.set(6); // no longer delivered
// #endregion

// #region equal
// Equal writes notify nobody. `equal` replaces `Object.is` for values compared by content.
const point = signal(
  { x: 0, y: 0 },
  { equal: (previous, next) => previous.x === next.x && previous.y === next.y },
);
let moves = 0;
point.subscribe(() => moves++);
point.set({ x: 0, y: 0 }); // a new object, but equal: no notification
point.set({ x: 1, y: 0 });
// #endregion

// #region computed
const price = signal(250);
const quantity = signal(2);
let runs = 0;
const total = computed(() => {
  runs++;
  return price() * quantity();
});
// Lazy: nothing runs until the first read, and a read with unchanged inputs uses the cache.
total();
total();
quantity.set(3); // marks `total` stale; it does not run yet
total(); // runs again: runs === 2
// #endregion

// #region dynamic
// Dependencies are whatever the last run read: here `discount` only while `member` is true.
const member = signal(false);
const discount = signal(10);
const due = computed(() => (member() ? total() - discount() : total()));
due(); // reads member and total only
discount.set(20); // not a dependency right now: `due` stays valid
member.set(true); // now it reads discount too
// #endregion

// #region errors
// A computed that throws caches the error until an input changes, then tries again.
const divisor = signal(0);
const share = computed(() => {
  if (divisor() === 0) throw new RangeError('divisor is 0');
  return 100 / divisor();
});
let failure: unknown;
try {
  share(); // every read rethrows the cached error
} catch (error) {
  failure = error;
}
divisor.set(4); // an input changed: the next read recomputes
// #endregion

// #region untracked
// `untracked` reads without depending: `receipt` updates with `total`, never with `customer`.
const customer = signal('Acme');
const receipt = computed(() => `${untracked(() => customer())}: ${total()}`);
// #endregion

assert.equal(readOnlyCount(), 6); // the view follows the signal
assert.equal('set' in readOnlyCount, false);
assert.deepEqual(delivered, [2, 3, 5]);
assert.equal(moves, 1);
assert.equal(runs, 2);
assert.equal(due(), 730);
assert(failure instanceof RangeError);
assert.equal(share(), 25);
assert.equal(receipt(), 'Acme: 750');
customer.set('Globex');
assert.equal(receipt(), 'Acme: 750');
assert.throws(() => computed(() => count.set(1))(), /cannot write a signal/);
