/** Tell apart the ways a compute call can fail, using the runtime directly with no compiled module. */
import assert from 'node:assert/strict';
import {
  type ComputeSignature,
  call,
  callSync,
  isComputeError,
  loadCompute,
  provideCompute,
} from '@joinbud/compute';

// #region signature
// A binding's wire layout: parameters, result, and the error value of a Rust `Result`.
// Generated bindings carry this for you; it is written out here to call the runtime directly.
// Rust: #[export] pub fn scale(value: i64, factor: u32) -> Result<i64, String>
const scale: ComputeSignature = [['i64', 'u32'], 'i64', 'string'];

async function codeOf(work: Promise<unknown>) {
  try {
    await work;
    return 'none';
  } catch (error) {
    // Branch on the code. Messages are for people and may change.
    return isComputeError(error) ? error.code : 'unexpected';
  }
}
// #endregion

// #region invalid
// Arguments are checked before anything is loaded: a 64-bit integer must be a bigint, and a
// u32 must be a whole number in range.
const notBigint = await codeOf(call('accounting#scale', scale, [21, 2]));
const negative = await codeOf(call('accounting#scale', scale, [21n, -1]));
const fraction = await codeOf(call('accounting#scale', scale, [21n, 1.5]));
// #endregion

// #region unavailable
// Valid arguments, but no compiled module has been provided yet.
const noModule = await codeOf(call('accounting#scale', scale, [21n, 2]));
// #endregion

// #region load
// The module is loaded on the first call. A failed load is reported and tried again next time.
let attempts = 0;
provideCompute(() => {
  attempts++;
  throw new Error('offline');
});
const firstLoad = await codeOf(call('accounting#scale', scale, [21n, 2]));
const secondLoad = await codeOf(call('accounting#scale', scale, [21n, 2]));
// #endregion

// #region cancel
// An aborted signal cancels delivery before the module is touched.
const stop = new AbortController();
stop.abort();
const cancelled = await codeOf(call('accounting#scale', scale, [21n, 2], { signal: stop.signal }));
// #endregion

// #region sync
// The synchronous form (`scaleSync` in generated bindings) throws instead of rejecting.
// Arguments are checked first. Then the module must already be loaded on this thread, which
// `loadCompute` does; generated bindings export it as `ready()`.
function syncCodeOf(work: () => unknown) {
  try {
    work();
    return 'none';
  } catch (error) {
    return isComputeError(error) ? error.code : 'unexpected';
  }
}
const syncInvalid = syncCodeOf(() => callSync('accounting#scale', scale, [21, 2]));
const syncNotLoaded = syncCodeOf(() => callSync('accounting#scale', scale, [21n, 2]));
// Loading reports a failure the same way a first call does.
const loadFailed = await codeOf(loadCompute());
// #endregion

assert.deepEqual([syncInvalid, syncNotLoaded], ['INPUT_INVALID', 'BACKEND_UNAVAILABLE']);
assert.equal(loadFailed, 'TRANSPORT_ERROR');
assert.deepEqual(
  [notBigint, negative, fraction],
  ['INPUT_INVALID', 'INPUT_INVALID', 'INPUT_INVALID'],
);
assert.equal(noModule, 'BACKEND_UNAVAILABLE');
assert.deepEqual([firstLoad, secondLoad], ['TRANSPORT_ERROR', 'TRANSPORT_ERROR']);
assert.equal(cancelled, 'CANCELLED');
assert.equal(attempts, 3);
