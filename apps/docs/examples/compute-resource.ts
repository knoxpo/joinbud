/** Use a compute function as a resource: compute on the server, send the exact result, and reuse it in the browser. */
import assert from 'node:assert/strict';
import type { ComputeCallOptions } from '@joinbud/compute';
import { computeResource, decodeComputeValue, encodeComputeValue } from '@joinbud/compute/resource';
import { createReactiveScope, signal } from '@joinbud/signals';

// #region binding
// Stands in for a generated binding such as `calculateTotal` from
// `virtual:joinbud/compute/accounting`, so the example runs without a compiled module.
let calls = 0;
async function calculateTotal(
  input: { quantity: number; unitPriceMinor: bigint },
  _options?: ComputeCallOptions,
) {
  calls++;
  return { totalMinor: BigInt(input.quantity) * input.unitPriceMinor };
}
// #endregion

// #region transfer
// What identifies one result: where it belongs, its schema version and its arguments.
const transfer = {
  scope: 'invoice/total',
  version: '1',
  key: (input: { quantity: number; unitPriceMinor: bigint }) =>
    `${input.quantity}x${input.unitPriceMinor}`,
  maxAgeMs: 60_000,
};
// #endregion

// #region server
// On the server: compute once and export the result. A bigint survives the trip to JSON.
const onServer = computeResource({
  params: () => ({ quantity: 2, unitPriceMinor: 4611686018427387903n }),
  compute: calculateTotal,
  transfer,
});
const computedOnServer = await onServer.preload();
const page = JSON.stringify(onServer.transfer());
// #endregion

// #region browser
// In the browser: seed before activating. The value is there at once and nothing is computed.
const owner = createReactiveScope();
const quantity = signal(2);
const total = computeResource({
  owner,
  params: () => ({ quantity: quantity(), unitPriceMinor: 4611686018427387903n }),
  compute: calculateTotal,
  transfer,
});
const seeded = total.seed(JSON.parse(page));
owner.activate();
total.activate();
const afterHydration = { value: total.value(), calls };

// A changed parameter computes again, like any resource.
quantity.set(1);
await new Promise((resolve) => setTimeout(resolve, 5));
const afterChange = { value: total.value(), calls };
owner.dispose();
// #endregion

// #region codec
// The codec is also available on its own, for values you send yourself.
const wire = JSON.stringify(encodeComputeValue({ id: 18446744073709551615n, ratio: Number.NaN }));
const restored = decodeComputeValue(JSON.parse(wire)) as { id: bigint; ratio: number };
// #endregion

assert.deepEqual(computedOnServer, {
  status: 'success',
  value: { totalMinor: 9223372036854775806n },
});
assert.equal(seeded, true);
assert.deepEqual(afterHydration, { value: { totalMinor: 9223372036854775806n }, calls: 1 });
assert.deepEqual(afterChange, { value: { totalMinor: 4611686018427387903n }, calls: 2 });
assert.equal(restored.id, 18446744073709551615n);
assert.ok(Number.isNaN(restored.ratio));
