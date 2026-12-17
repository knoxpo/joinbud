/** How compute bindings behave while Rust is edited during development: generations, stable proxies and what a caller sees. */
import assert from 'node:assert/strict';
import {
  ComputeError,
  type ComputeSignature,
  invoke,
  invokeSync,
  loadRegistered,
  onComputeGeneration,
  registerCompute,
} from '@joinbud/compute';

// #region helpers
const codeOf = (work: Promise<unknown>) =>
  work.then(
    () => 'none',
    (error) => (error instanceof ComputeError ? error.code : 'unexpected'),
  );
// #endregion

// #region proxy
// The development server generates this for you. A binding names its module and export, not
// a generation, so a function imported before an edit keeps working afterwards.
const scale = (value: bigint, factor: number) =>
  invoke('accounting', 'accounting#scale', [value, factor]);
const beforeAnyBuild = await codeOf(scale(2n, 3));
// #endregion

// #region generations
// Each successful rebuild registers the next generation. The loader is only called when a
// binding is first used; here it would fetch the rebuilt module.
const published: number[] = [];
const stop = onComputeGeneration((_module, generation) => published.push(generation));
const load = () => fetch('/@joinbud/compute/accounting.wasm');
const v1: ComputeSignature = [['i64', 'u32'], 'i64', 'string'];
registerCompute('accounting', 1, load, { 'accounting#scale': v1 });
registerCompute('accounting', 2, load, { 'accounting#scale': v1 });
// A slow rebuild that finishes late cannot replace a newer generation.
registerCompute('accounting', 1, load, { 'accounting#scale': v1 });
// #endregion

// #region sync
// The synchronous form of a development binding goes through the registry too. It needs the
// newest generation loaded on this thread, which the binding module's `ready()` does by
// calling `loadRegistered`. Nothing serves the module in this example, so loading fails.
let syncBeforeLoad = 'none';
try {
  invokeSync('accounting', 'accounting#scale', [2n, 3]);
} catch (error) {
  syncBeforeLoad = error instanceof ComputeError ? error.code : 'unexpected';
}
const loadWithoutServer = await codeOf(loadRegistered('accounting'));
// #endregion

// #region contract
// Generation 3 changes the Rust signature. The old caller's arguments are checked against the
// new contract, so it gets a clear error instead of sending the wrong bytes.
registerCompute('accounting', 3, load, {
  'accounting#scale': [['i64', 'u32', 'bool'], 'i64', 'string'],
});
const afterSignatureChange = await codeOf(scale(2n, 3));

// Generation 4 removes the function.
registerCompute('accounting', 4, load, {});
const afterRemoval = await codeOf(scale(2n, 3));
stop();
// #endregion

assert.equal(beforeAnyBuild, 'BACKEND_UNAVAILABLE');
assert.equal(syncBeforeLoad, 'BACKEND_UNAVAILABLE');
assert.equal(loadWithoutServer, 'TRANSPORT_ERROR');
assert.deepEqual(published, [1, 2, 3, 4]);
assert.equal(afterSignatureChange, 'INPUT_INVALID');
assert.equal(afterRemoval, 'BACKEND_UNAVAILABLE');
