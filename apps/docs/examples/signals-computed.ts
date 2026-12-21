/** Derive temperature readings with lazy, cached computed values that track their reads dynamically. */
import assert from 'node:assert/strict';
import { computed, signal } from '@joinbud/delta';

// #region lazy
const celsius = signal(20);

// Nothing runs yet: a computed value waits until something reads it.
const fahrenheit = computed(() => (celsius() * 9) / 5 + 32);

console.log(fahrenheit()); // runs the calculation: 68
console.log(fahrenheit()); // cached: no rerun until celsius changes
// #endregion

// #region dynamic
const unit = signal<'C' | 'F'>('C');

// Only the branch that runs is tracked. While the unit is 'C',
// this value does not depend on `fahrenheit` at all.
const display = computed(() => (unit() === 'C' ? `${celsius()} °C` : `${fahrenheit()} °F`));
// #endregion

// #region equal
// A new object on every run would look like a change to every reader.
// `equal` keeps the previous object while the rounded reading is the same.
const status = computed(() => ({ rounded: Math.round(celsius()), warm: celsius() > 24 }), {
  equal: (left, right) => left.rounded === right.rounded && left.warm === right.warm,
});
// #endregion

// #region errors
const sensor = signal<number | null>(20);

// A computation that throws keeps the error. Every read rethrows it
// until one of its inputs changes and it runs again.
const reading = computed(() => {
  const value = sensor();
  if (value === null) throw new Error('Sensor offline');
  return value;
});
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
let runs = 0;
const counted = computed(() => {
  runs++;
  return celsius() * 2;
});
assert.equal(runs, 0);
counted();
counted();
assert.equal(runs, 1);
celsius.set(21);
assert.equal(runs, 1);
counted();
assert.equal(runs, 2);

assert.equal(display(), '21 °C');
unit.set('F');
assert.equal(display(), '69.8 °F');

const first = status();
const statuses: number[] = [];
const stop = status.subscribe((value) => statuses.push(value.rounded));
celsius.set(21.2); // still rounds to 21: same object, no notification
assert.equal(status(), first);
celsius.set(25);
stop();
assert.deepEqual(statuses, [25]);

sensor.set(null);
assert.throws(() => reading(), /Sensor offline/);
sensor.set(19);
assert.equal(reading(), 19);

const write = computed(() => sensor.set(1));
assert.throws(() => write(), /cannot write a signal/);
