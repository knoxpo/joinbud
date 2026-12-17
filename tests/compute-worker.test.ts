import { expect, test } from 'bun:test';
import { type ComputeSignature, call, provideCompute } from '../packages/compute/dist/index.js';
import { compileEntry } from './compute-build';

// Iteration 2.3 (A-38): heavy work runs in one shared worker with a bounded queue, and the
// three cancellation levels behave differently.
const SPIN: ComputeSignature = [['u32'], 'u64', null];
const SCALE: ComputeSignature = [['i64', 'u32'], 'i64', 'string'];
const HEAVY = 400_000_000;

const code = async (work: Promise<unknown>) => {
  try {
    await work;
    return 'none';
  } catch (error) {
    return (error as { code: string }).code;
  }
};
// How long the event loop was blocked at worst while `work` ran.
async function longestStall(work: Promise<unknown>) {
  let worst = 0;
  let last = performance.now();
  const timer = setInterval(() => {
    const now = performance.now();
    worst = Math.max(worst, now - last);
    last = now;
  }, 5);
  await work.catch(() => {});
  clearInterval(timer);
  return worst;
}

test('background compute: responsive thread, one instance, queue and cancellation levels', async () => {
  const wasm = await compileEntry('contract', 'all');
  if (!wasm) return;
  let loads = 0;
  provideCompute(() => {
    loads++;
    return wasm;
  });

  // The same work, on this thread and in the worker.
  const started = performance.now();
  const here = await call('accounting#spin', SPIN, [HEAVY]);
  const blocking = performance.now() - started;
  const stall = await longestStall(
    call('accounting#spin', SPIN, [HEAVY], { background: true }).then((there) => {
      expect(there).toBe(here);
    }),
  );
  // On this thread the call blocks for its whole duration; in the worker the loop keeps turning.
  console.info(
    `spin: ${blocking.toFixed(0)} ms on this thread; longest stall with the worker ${stall.toFixed(0)} ms`,
  );
  expect(blocking).toBeGreaterThan(100);
  expect(stall).toBeLessThan(blocking / 4);

  // Calls queue behind the running one and all complete, in order, on one compiled module.
  const order: number[] = [];
  const queued = [1, 2, 3].map((n) =>
    call('accounting#scale', SCALE, [BigInt(n), 10], { background: true }).then((value) => {
      order.push(Number(value));
    }),
  );
  await Promise.all(queued);
  expect(order).toEqual([10, 20, 30]);
  expect(loads).toBe(1);

  // Level one: a call cancelled while it waits never starts.
  const first = call('accounting#spin', SPIN, [HEAVY], { background: true });
  const waiting = new AbortController();
  const never = code(
    call('accounting#explode', [['u32'], 'u32', null], [1], {
      background: true,
      signal: waiting.signal,
    }),
  );
  waiting.abort();
  expect(await never).toBe('CANCELLED');
  // Had it run, its panic would have replaced the worker and failed this call.
  expect(await first).toBe(here);

  // Level three: a running background call is actually stopped, well before it would finish.
  const running = new AbortController();
  const stopped = performance.now();
  const interrupted = code(
    call('accounting#spin', SPIN, [4_000_000_000], { background: true, signal: running.signal }),
  );
  setTimeout(() => running.abort(), 20);
  expect(await interrupted).toBe('CANCELLED');
  expect(performance.now() - stopped).toBeLessThan(blocking * 2);
  // The next call gets a fresh worker and works.
  expect(await call('accounting#scale', SCALE, [7n, 3], { background: true })).toBe(21n);

  // A timeout stops the call the same way and has its own code.
  expect(
    await code(call('accounting#spin', SPIN, [4_000_000_000], { background: true, timeoutMs: 20 })),
  ).toBe('TIMEOUT');

  // A call that can be stopped goes to the worker without being told to: with only a
  // signal it is interrupted, with only a deadline it times out.
  const plain = new AbortController();
  const began = performance.now();
  const halted = code(call('accounting#spin', SPIN, [4_000_000_000], { signal: plain.signal }));
  setTimeout(() => plain.abort(), 20);
  expect(await halted).toBe('CANCELLED');
  expect(performance.now() - began).toBeLessThan(blocking * 2);
  expect(await code(call('accounting#spin', SPIN, [4_000_000_000], { timeoutMs: 20 }))).toBe(
    'TIMEOUT',
  );

  // Level two: kept on this thread, the call cannot be interrupted, only its result dropped.
  const late = new AbortController();
  const dropped = code(
    call('accounting#scale', SCALE, [1n, 1], { signal: late.signal, background: false }),
  );
  late.abort();
  expect(await dropped).toBe('CANCELLED');

  // A panic in the worker is a trap; the worker is replaced.
  expect(
    await code(call('accounting#explode', [['u32'], 'u32', null], [1], { background: true })),
  ).toBe('MODULE_TRAP');
  expect(await call('accounting#scale', SCALE, [2n, 2], { background: true })).toBe(4n);

  // The queue is bounded: past its limit a call is refused, not buffered without end.
  const flood = Array.from({ length: 300 }, () =>
    code(call('accounting#scale', SCALE, [1n, 1], { background: true })),
  );
  const results = await Promise.all(flood);
  expect(results.filter((c) => c === 'BACKEND_UNAVAILABLE').length).toBeGreaterThan(0);
  expect(results.filter((c) => c === 'none').length).toBeGreaterThanOrEqual(256);
  expect(loads).toBe(1);
  // Replacing the module while a background call runs settles that call instead of leaving
  // it waiting on a worker that no longer exists.
  const orphan = code(call('accounting#spin', SPIN, [4_000_000_000], { background: true }));
  await new Promise((resolve) => setTimeout(resolve, 30));
  provideCompute(() => wasm);
  expect(await orphan).toBe('CANCELLED');

  // Where no worker can be started, a call moved there by default runs on this thread
  // instead, and later ones go straight to it.
  const RealWorker = globalThis.Worker;
  let attempts = 0;
  globalThis.Worker = class {
    constructor() {
      attempts++;
      throw new Error('no workers here');
    }
  } as unknown as typeof Worker;
  try {
    provideCompute(() => wasm);
    const quiet = new AbortController();
    expect(await call('accounting#scale', SCALE, [5n, 5], { signal: quiet.signal })).toBe(25n);
    expect(await call('accounting#scale', SCALE, [6n, 5], { signal: quiet.signal })).toBe(30n);
    expect(attempts).toBe(1);
    // Asked for by name, the failure is reported.
    expect(await code(call('accounting#scale', SCALE, [1n, 1], { background: true }))).toBe(
      'TRANSPORT_ERROR',
    );
  } finally {
    globalThis.Worker = RealWorker;
    provideCompute(() => wasm);
  }
}, 300_000);

test('repeated work releases its memory, and a caller keeps its own buffers', async () => {
  const wasm = await compileEntry('contract', 'all');
  if (!wasm) return;
  provideCompute(() => wasm);
  const AVERAGE: ComputeSignature = [[['list', 'f64']], 'f64', null];
  // 800 kB of arguments per call. Kept across calls, 300 calls would hold 240 MB.
  const values = Array.from({ length: 100_000 }, (_, i) => i / 7);
  const round = async (count: number, background: boolean) => {
    for (let i = 0; i < count; i++)
      expect(await call('accounting#calculate_average', AVERAGE, [values], { background })).toBe(
        7142.785714285715,
      );
  };
  for (const background of [false, true]) {
    await round(30, background);
    Bun.gc(true);
    const before = process.memoryUsage().rss;
    await round(300, background);
    Bun.gc(true);
    const grown = (process.memoryUsage().rss - before) / (1 << 20);
    console.info(
      `300 calls ${background ? 'in the worker' : 'on this thread'}: ${grown.toFixed(1)} MiB`,
    );
    expect(grown).toBeLessThan(64);
  }
  // Arguments are copied: a buffer passed to the worker is not detached.
  const BYTES: ComputeSignature = [['bytes'], 'bytes', null];
  const mine = Uint8Array.from([1, 2, 3]);
  await call('accounting#missing', BYTES, [mine], { background: true }).catch(() => {});
  expect([...mine]).toEqual([1, 2, 3]);
}, 300_000);
