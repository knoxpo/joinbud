/** Hold thermostat settings in writable signals with custom equality, peeks and read-only views. */
import assert from 'node:assert/strict';
import { signal } from '@joinbud/signals';

// #region equality
// A target temperature with half-degree precision. Writes that round to the
// same value count as equal, so nobody is notified.
const target = signal(21, {
  equal: (left, right) => Math.round(left * 2) === Math.round(right * 2),
});

target.set(21.1); // rounds to 21: no change
target.set(21.5); // a real change: observers are notified
// #endregion

// #region immutable
interface Schedule {
  wake: string;
  sleep: string;
}

const schedule = signal<Schedule>({ wake: '07:00', sleep: '23:00' });

// Write a new object. Mutating `schedule().wake` in place would notify nobody.
schedule.update((current) => ({ ...current, wake: '06:30' }));
// #endregion

// #region peek
const mode = signal<'heat' | 'cool'>('heat');

// `peek()` reads the value without becoming a dependency of the
// computed value or effect that is currently running.
const label = `${target()}° (${mode.peek()})`;
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
assert.equal(target(), 21.5);
assert.deepEqual(schedule(), { wake: '06:30', sleep: '23:00' });
assert.equal(label, '21.5° (heat)');

const seen: number[] = [];
const stop = target.subscribe((value) => seen.push(value));
target.set(21.6); // rounds to 21.5: equal
target.set(22);
stop();
assert.deepEqual(seen, [22]);

const before = schedule();
const notified: Schedule[] = [];
const unsubscribe = schedule.subscribe((value) => notified.push(value));
schedule().sleep = '22:00'; // in-place mutation: nobody is told
assert.deepEqual(notified, []);
assert.equal(schedule(), before);
unsubscribe();
