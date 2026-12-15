/** Change a delivery address in one batch so observers see one settled update instead of two. */
import assert from 'node:assert/strict';
import { batch, computed, signal } from '@joinbud/signals';

// #region batch
const street = signal('1 Main Street');
const city = signal('Leeds');
const label = computed(() => `${street()}, ${city()}`);

const stop = label.subscribe((value) => console.log('Ship to', value));

// Without the batch, the subscriber would first see "9 High Street, Leeds",
// an address that never existed.
batch(() => {
  street.set('9 High Street');
  city.set('York');
}); // logs once: "Ship to 9 High Street, York"
// #endregion

// #region reads
// Writes apply at once, so reads inside the batch see the new values.
// `batch` returns whatever its callback returns.
const confirmed = batch(() => {
  city.set('Bath');
  return label(); // "9 High Street, Bath"
});
// #endregion

// #region nested
function moveTo(nextStreet: string, nextCity: string) {
  batch(() => {
    street.set(nextStreet);
    city.set(nextCity);
  });
}

// Batches nest. Observers run once, when the outermost batch ends.
batch(() => {
  moveTo('2 Mill Lane', 'Hull');
  moveTo('5 Park Road', 'Leeds');
});
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
assert.equal(confirmed, '9 High Street, Bath');
stop();

const seen: string[] = [];
const unsubscribe = label.subscribe((value) => seen.push(value));
batch(() => {
  moveTo('7 Bridge Street', 'Hull');
  moveTo('5 Park Road', 'Leeds');
});
assert.deepEqual(seen, []); // ended where it started: nobody is notified
street.set('8 Kings Road');
city.set('York');
assert.deepEqual(seen, ['8 Kings Road, Leeds', '8 Kings Road, York']);

// A batch that throws keeps the writes made before the error, notifies,
// and then rethrows.
assert.throws(
  () =>
    batch(() => {
      city.set('Hull');
      throw new Error('Address rejected');
    }),
  /Address rejected/,
);
assert.equal(city(), 'Hull');
assert.deepEqual(seen.at(-1), '8 Kings Road, Hull');
unsubscribe();
