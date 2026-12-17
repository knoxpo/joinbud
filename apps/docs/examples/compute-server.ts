/** Route compute calls somewhere other than a WebAssembly module: a custom transport, and a native server process that is not there. */
import assert from 'node:assert/strict';
import {
  ComputeError,
  type ComputeSignature,
  call,
  provideComputeTransport,
} from '@joinbud/compute';
import { createComputeProcess, provideComputeProcess } from '@joinbud/compute/process';

// #region helpers
const scale: ComputeSignature = [['i64', 'u32'], 'i64', 'string'];
const codeOf = (work: Promise<unknown>) =>
  work.then(
    () => 'none',
    (error) => (error instanceof ComputeError ? error.code : 'unexpected'),
  );
// #endregion

// #region transport
// A transport receives the encoded arguments and returns the encoded reply. This one answers
// in process: it reads an i64 and a u32 and replies with their product (status byte 0, then
// the value), which is what the Rust wrapper for `scale` would send.
provideComputeTransport(async (exportId, input) => {
  if (exportId !== 'accounting#scale') return new Uint8Array([3]); // not served here
  const view = new DataView(input.buffer, input.byteOffset, input.byteLength);
  const reply = new Uint8Array(9);
  new DataView(reply.buffer).setBigInt64(
    1,
    view.getBigInt64(0, true) * BigInt(view.getUint32(8, true)),
    true,
  );
  return reply;
});
const viaTransport = await call('accounting#scale', scale, [-21n, 2]);
const notServed = await codeOf(call('accounting#other', scale, [1n, 1]));
// #endregion

// #region process
// A native compute process is started on the first call and restarted if it exits. Here the
// executable does not exist, so every start fails: the call that needed it is reported as a
// trap, and once the restart limit is passed, calls are refused without trying again.
const server = provideComputeProcess('/nonexistent/compute-server', { maxRestarts: 1 });
const first = await codeOf(call('accounting#scale', scale, [1n, 1]));
const second = await codeOf(call('accounting#scale', scale, [1n, 1]));
const third = await codeOf(call('accounting#scale', scale, [1n, 1]));
const restarts = server.restarts();
server.close();
const afterClose = await codeOf(call('accounting#scale', scale, [1n, 1]));
// #endregion

// #region own
// `createComputeProcess` gives the transport without installing it, to compose your own.
const standalone = createComputeProcess('/nonexistent/compute-server');
const direct = await standalone.transport('accounting#scale', new Uint8Array(12)).then(
  () => 'none',
  (error: ComputeError) => error.code,
);
standalone.close();
// #endregion

assert.equal(viaTransport, -42n);
assert.equal(notServed, 'BACKEND_UNAVAILABLE');
assert.deepEqual([first, second, third], ['MODULE_TRAP', 'MODULE_TRAP', 'BACKEND_UNAVAILABLE']);
assert.equal(restarts, 1);
assert.equal(afterClose, 'CANCELLED');
assert.equal(direct, 'MODULE_TRAP');
