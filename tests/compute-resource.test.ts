import { expect, test } from 'bun:test';
import {
  type ComputeCallOptions,
  type ComputeSignature,
  call,
  provideCompute,
} from '../packages/compute/dist/index.js';
import {
  computeResource,
  decodeComputeValue,
  encodeComputeValue,
} from '../packages/compute/dist/resource.js';
import { createReactiveScope, signal } from '../packages/signals/dist/index.js';
import { compileEntry } from './compute-build';

// Iteration 2.4: a compute result as a resource, computed once on the server and reused in
// the browser, with exact integers and stable errors on both sides.
const SCALE: ComputeSignature = [['i64', 'u32'], 'i64', 'string'];
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

test('transfer codec is exact and rejects anything that is not plain data', () => {
  const value = {
    big: 9223372036854775807n,
    negative: -9223372036854775808n,
    odd: [Number.NaN, Number.POSITIVE_INFINITY, -0, 1.5],
    bytes: new Uint8Array([0, 127, 255]),
    doubles: new Float64Array([1.5, -0, Number.POSITIVE_INFINITY]),
    wide: new BigInt64Array([-9223372036854775808n, 1n]),
    nested: { text: 'ok', none: null, flag: true },
  };
  const wire = JSON.parse(JSON.stringify(encodeComputeValue(value)));
  const back = decodeComputeValue(wire) as typeof value;
  expect(back).toEqual(value);
  expect(Object.is(back.odd[2], -0)).toBe(true);
  for (const hostile of [
    { $joinbud: 'bigint', value: '1e9' },
    { $joinbud: 'function', value: 'x' },
    { $joinbud: 'bigint', value: '1', extra: true },
    { $joinbud: 'bytes', value: '***' },
    // Three bytes are not a whole number of doubles.
    { $joinbud: 'f64', value: 'AAAA' },
  ])
    expect(() => decodeComputeValue(hostile)).toThrow('Invalid transferred compute value');
  let deep: unknown = 1;
  for (let i = 0; i < 100; i++) deep = [deep];
  expect(() => decodeComputeValue(deep)).toThrow('Invalid transferred compute value');
  // A megabyte of bytes: larger than one call's argument limit.
  const large = Uint8Array.from({ length: 1 << 20 }, (_, i) => i & 255);
  expect(decodeComputeValue(JSON.parse(JSON.stringify(encodeComputeValue(large))))).toEqual(large);
});

test('compute resource: computed once on the server, reused in the browser, isolated per request', async () => {
  const wasm = await compileEntry('contract', 'all');
  if (!wasm) return;
  let loads = 0;
  let computed = 0;
  const scale = (params: { value: bigint; factor: number }, options?: ComputeCallOptions) => {
    computed++;
    return call(
      'accounting#scale',
      SCALE,
      [params.value, params.factor],
      options,
    ) as Promise<bigint>;
  };
  const transfer = {
    scope: 'invoice',
    version: '1',
    key: (p: { value: bigint; factor: number }) => `${p.value}*${p.factor}`,
    maxAgeMs: 60_000,
  };

  // Server: one request computes and exports its result.
  provideCompute(() => {
    loads++;
    return wasm;
  });
  const request = { value: 4611686018427387903n, factor: 2 };
  const onServer = computeResource({ params: () => request, compute: scale, transfer });
  expect(await onServer.preload()).toEqual({ status: 'success', value: 9223372036854775806n });
  const record = JSON.parse(JSON.stringify(onServer.transfer()));
  expect([computed, loads]).toEqual([1, 1]);

  // Browser: a fresh runtime whose module has not been loaded.
  let browserLoads = 0;
  provideCompute(() => {
    browserLoads++;
    return wasm;
  });
  const owner = createReactiveScope();
  const factor = signal(2);
  const inBrowser = computeResource({
    owner,
    params: () => ({ value: request.value, factor: factor() }),
    compute: scale,
    transfer,
  });
  expect(inBrowser.seed(record)).toBe(true);
  owner.activate();
  inBrowser.activate();
  await settle();
  // The exact 64-bit value arrived, nothing was computed again, and no module was loaded.
  expect(inBrowser.value()).toBe(9223372036854775806n);
  expect(inBrowser.status()).toBe('success');
  expect([computed, browserLoads]).toEqual([1, 0]);

  // A parameter change computes, lazily loading the module then.
  factor.set(1);
  await settle();
  await settle();
  expect(inBrowser.value()).toBe(request.value);
  expect([computed, browserLoads]).toEqual([2, 1]);

  // A Rust error is the same typed failure through the resource; nothing is transferred.
  factor.set(4);
  await settle();
  await settle();
  expect(inBrowser.status()).toBe('error');
  expect((inBrowser.error() as { code: string; message: string }).code).toBe('DOMAIN_ERROR');
  expect((inBrowser.error() as { message: string }).message).toBe('overflow');
  owner.dispose();

  // Concurrent requests share the stateless module but never each other's values.
  const results = await Promise.all(
    Array.from({ length: 25 }, (_, n) => {
      const mine = computeResource({
        params: () => ({ value: BigInt(n), factor: 3 }),
        compute: scale,
      });
      return mine.preload().then((r) => (r.status === 'success' ? r.value : null));
    }),
  );
  expect(results).toEqual(Array.from({ length: 25 }, (_, n) => BigInt(n * 3)));
  expect(browserLoads).toBe(1);
}, 300_000);
