/** Structured stores with field handles, scoped atoms and a cancellable resource in JoinBud Delta. */
import assert from 'node:assert/strict';
import { createReactiveScope, flushEffects, signal } from '@joinbud/delta';
import { atom, atomAction, atomDerive, createAtomStore } from '@joinbud/delta/atoms';
import { resource } from '@joinbud/delta/resources';
import { store } from '@joinbud/delta/store';

// #region store
const settings = store({ theme: 'light', address: { city: 'Pune', pin: '411001' } });
// A handle on one path: writing the city never notifies readers of `theme`.
const city = settings.field('address', 'city');
city.set('Mumbai');
settings.patch({ theme: 'dark' });
// #endregion

// #region store-identity
// A write copies the containers on its path and shares everything else.
const before = settings.snapshot();
settings.field('address', 'pin').set('400001');
const after = settings.snapshot();
console.log(before === after, before.address === after.address); // false false: on the path
const profile = store<{ name: string; manager?: { name: string } }>({ name: 'Ada' });
console.log(profile.field('manager', 'name')()); // undefined: a missing parent reads as undefined
profile.replace({ name: 'Grace', manager: { name: 'Ada' } }); // a whole new value
// #endregion

// #region atoms
// An atom is a description; each atom store holds its own value.
const countAtom = atom(1);
const doubledAtom = atomDerive((get) => get(countAtom) * 2);
const reset = atomAction(({ set }, to: number) => set(countAtom, to));

const left = createAtomStore();
const right = createAtomStore();
left.bind(countAtom).set(5);
right.run(reset, 9);
// #endregion

// #region atoms-scope
// One atom store per request, released with the request's scope.
const request = createReactiveScope();
const perRequest = createAtomStore({ scope: request });
perRequest.bind(countAtom).set(2);
request.dispose(); // its atom instances are released
// #endregion

// #region resource
// A new source cancels the load in flight; its late result is dropped.
const scope = createReactiveScope();
scope.activate();
const customerId = signal('C1');
const customer = scope.run(() =>
  resource({
    source: customerId,
    load: async (id, { abortSignal }) => {
      if (abortSignal?.aborted) throw new Error('cancelled');
      return { id, name: `Customer ${id}` };
    },
  }),
);
flushEffects(scope);
// #endregion

assert.deepEqual(settings.snapshot(), {
  theme: 'dark',
  address: { city: 'Mumbai', pin: '400001' },
});
assert.equal(before.theme, after.theme);
assert.equal(profile.field('manager', 'name')(), 'Ada');
assert.equal(left.bind(doubledAtom)(), 10);
assert.equal(right.bind(doubledAtom)(), 18);
await Promise.resolve();
await Promise.resolve(); // let the first load settle
assert.deepEqual(customer.value(), { id: 'C1', name: 'Customer C1' });

// #region resource-state
// `state` is one snapshot of status, last value and error; `value` keeps the last loaded value.
customerId.set('C2'); // a new source: a new load starts and the old one is cancelled
flushEffects(scope);
const status = customer.state();
console.log(status.status, status.value); // 'loading', still the C1 customer while C2 loads
customer.reload(); // load again for the same source, cancelling the load in flight
scope.dispose(); // cancels whatever is in flight
// #endregion

assert.equal(status.status, 'loading');
assert.deepEqual(status.value, { id: 'C1', name: 'Customer C1' });
