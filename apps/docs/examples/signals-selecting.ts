/** Project one field of a profile, combine signals into a tuple and merge them into a record. */
import assert from 'node:assert/strict';
import { combine, mergeSignals, select, signal } from '@joinbud/signals';

// #region select
interface Profile {
  name: string;
  email: string;
  lastSeen: number;
}

const profile = signal<Profile>({ name: 'Ada', email: 'ada@example.com', lastSeen: 0 });

// Readers of `name` are notified only when the name changes,
// not every time `lastSeen` is updated.
const name = select(profile, (value) => value.name);

// A third argument compares projected values, here case-insensitively.
const email = select(
  profile,
  (value) => value.email,
  (left, right) => left.toLowerCase() === right.toLowerCase(),
);
// #endregion

// #region combine
const price = signal(40);
const quantity = signal(2);

// A tuple of the current values, in order.
const line = combine([price, quantity]); // [40, 2]

// With a projection, the result is one derived value.
const subtotal = combine([price, quantity], ([each, count]) => each * count);
// #endregion

// #region merge
const city = signal('Leeds');
const postcode = signal('LS1 4AP');

// A record with one key per signal. It keeps the same object while every
// value is unchanged, so it is safe to pass to code that compares by reference.
const address = mergeSignals({ city, postcode }); // { city: 'Leeds', postcode: 'LS1 4AP' }
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
const names: string[] = [];
const stopName = name.subscribe((value) => names.push(value));
profile.update((value) => ({ ...value, lastSeen: 1 }));
profile.update((value) => ({ ...value, name: 'Ada L.' }));
stopName();
assert.deepEqual(names, ['Ada L.']);

const emails: string[] = [];
const stopEmail = email.subscribe((value) => emails.push(value));
profile.update((value) => ({ ...value, email: 'ADA@example.com' }));
stopEmail();
assert.deepEqual(emails, []);
assert.equal(email(), 'ada@example.com');

assert.deepEqual(line(), [40, 2]);
assert.equal(subtotal(), 80);
const before = line();
price.set(40);
assert.equal(line(), before);
quantity.set(3);
assert.deepEqual(line(), [40, 3]);
assert.equal(subtotal(), 120);

const first = address();
assert.deepEqual(first, { city: 'Leeds', postcode: 'LS1 4AP' });
city.set('Leeds');
assert.equal(address(), first);
city.set('York');
assert.deepEqual(address(), { city: 'York', postcode: 'LS1 4AP' });
