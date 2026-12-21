/** Inspect a JoinBud Delta graph: node state, the connected graph, a bounded trace and why a value changed. */
import assert from 'node:assert/strict';
import { computed, signal } from '@joinbud/delta';
import { graph, inspect, label, trace, whyUpdated } from '@joinbud/delta/devtools';

// #region inspect
const price = label(signal(100), 'price');
const quantity = label(signal(2), 'quantity');
const total = label(
  computed(() => price() * quantity()),
  'total',
);

console.log(inspect(total)); // kind, change count, subscribers, stale, failed: evaluates nothing
console.log(graph([total]).map((node) => node.id)); // everything connected to `total`
// #endregion

// #region why
const reasons: string[][] = [];
const stopWhy = whyUpdated(total, (reason) => reasons.push([...reason.changed]));
const log = trace(total, 'total', { limit: 50 }); // values are kept only with { values: true }
quantity.set(3);
console.log(reasons.at(-1)); // ['quantity']
stopWhy();
log.stop();
// #endregion

assert.deepEqual(reasons, [['quantity']]);
assert.equal(log.entries.length, 1);
assert.equal(inspect(total).kind, 'computed');
assert.deepEqual(
  graph([total])
    .map((node) => node.id)
    .sort(),
  ['price', 'quantity', 'total'],
);
