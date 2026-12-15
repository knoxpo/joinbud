/** Keep a writable page number and shipping choice that reset when the data they depend on changes. */
import assert from 'node:assert/strict';
import { linkedSignal, signal } from '@joinbud/signals';

// #region reset
const search = signal('');

// The page number is yours to change, but a new search starts at page 1.
const page = linkedSignal({
  source: search,
  computation: () => 1,
});

page.set(3); // the user moves to page 3
search.set('lamps'); // a new search: page() is 1 again
// #endregion

// #region previous
interface Option {
  id: string;
  price: number;
}

const options = signal<Option[]>([
  { id: 'standard', price: 5 },
  { id: 'express', price: 15 },
]);

// `previous` holds the last source and the value just before the change,
// including manual writes. Keep the user's choice while it is still offered.
const shipping = linkedSignal<Option[], string>({
  source: options,
  computation: (list, previous) =>
    list.find((option) => option.id === previous?.value)?.id ?? list[0].id,
});
// #endregion

// #region source
const filters = signal({ query: '', sort: 'price' });

// Return only what should cause a reset. Sorting the same results keeps
// the page; a new query resets it. A fresh object here would reset on every change.
const resultsPage = linkedSignal({
  source: () => filters().query,
  computation: () => 1,
});
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
assert.equal(page(), 1);
page.set(2);
search.set('lamps'); // same search: kept
assert.equal(page(), 2);

assert.equal(shipping(), 'standard');
shipping.set('express');
options.set([
  { id: 'express', price: 12 },
  { id: 'pickup', price: 0 },
]);
assert.equal(shipping(), 'express');
options.set([{ id: 'pickup', price: 0 }]);
assert.equal(shipping(), 'pickup');

resultsPage.set(4);
filters.set({ query: '', sort: 'name' });
assert.equal(resultsPage(), 4);
filters.set({ query: 'desk', sort: 'name' });
assert.equal(resultsPage(), 1);

// The pitfall: a source that builds a new object resets on any change.
const noisy = linkedSignal({ source: () => ({ query: filters().query }), computation: () => 1 });
noisy.set(4);
filters.set({ query: 'desk', sort: 'price' });
assert.equal(noisy(), 1);
