/** Derive with JoinBud Delta: a linked choice that resets with its source, selections and combined snapshots. */
import assert from 'node:assert/strict';
import { combine, linkedSignal, mergeSignals, select, signal } from '@joinbud/delta';

// #region linked
const sizes = signal(['S', 'M', 'L']);
// Writable, but reset whenever `sizes` changes, keeping the choice when it is still offered.
const chosen = linkedSignal<string[], string>({
  source: sizes,
  computation: (list, previous) =>
    previous && list.includes(previous.value) ? previous.value : (list[0] as string),
});
chosen.set('L');
sizes.set(['M', 'L', 'XL']); // 'L' is still offered: kept
sizes.set(['XS', 'S']); // 'L' is gone: reset to 'XS'
// #endregion

// #region select
const profile = signal({ name: 'Ada', visits: 3 });
// Readers of `name` are not told about visits.
const name = select(profile, (value) => value.name);
const quantity = signal(2);
// One tuple, the same object while every item is unchanged; a projection gets the tuple.
const pair = combine([name, quantity]);
const line = combine([name, quantity], ([who, count]) => `${who} x${count}`);
const record = mergeSignals({ name, quantity });
// #endregion

assert.equal(chosen(), 'XS');
const before = pair();
profile.set({ name: 'Ada', visits: 4 });
assert.equal(pair(), before);
assert.equal(line(), 'Ada x2');
assert.deepEqual(record(), { name: 'Ada', quantity: 2 });
