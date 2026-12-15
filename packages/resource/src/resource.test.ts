import { expect, test } from 'bun:test';
import {
  action,
  createResourceCache,
  type ResourceTransferPolicy,
  resource,
} from '@joinbud/resource';
import { createReactiveScope, signal } from '@joinbud/signals';

function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (cause: Error) => void;
  const promise = new Promise<T>((ok, no) => {
    resolve = ok;
    reject = no;
  });
  return { promise, resolve, reject };
}
const turn = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

test('A-12 construction is idle, tracked parameters supersede work and late rejection cannot replace a new success', async () => {
  const owner = createReactiveScope(),
    page = signal(1);
  const reads: { p: number; signal: AbortSignal; result: ReturnType<typeof deferred<number>> }[] =
    [];
  const data = resource({
    owner,
    params: () => page(),
    loader: ({ params, abortSignal }) => {
      const result = deferred<number>();
      reads.push({ p: params, signal: abortSignal, result });
      return result.promise;
    },
  });
  await turn();
  expect(reads).toHaveLength(0);
  expect(data.status()).toBe('idle');
  owner.activate();
  await turn();
  expect(reads[0].p).toBe(1);
  page.set(2);
  expect(reads[0].signal.aborted).toBe(true);
  await turn();
  reads[1].result.resolve(20);
  await turn();
  reads[0].result.reject(Error('late'));
  await turn();
  expect(data.status()).toBe('success');
  expect(data.value()).toBe(20);
  expect(data.error()).toBeUndefined();
  page.set(3);
  expect(data.status()).toBe('refreshing');
  expect(data.value()).toBe(20);
  await turn();
  const attempt = data.refresh();
  await turn();
  data.cancel();
  expect(await attempt).toEqual({ status: 'cancelled' });
  expect(data.status()).toBe('cancelled');
  reads[2].result.resolve(30);
  reads[3].result.resolve(31);
  await turn();
  expect(data.value()).toBe(20);
  owner.dispose();
  page.set(4);
  await turn();
  expect(reads).toHaveLength(4);
  expect(() => data.preload()).toThrow('disposed');
});

test('last consumer releases a shared load, cached values expire and independent request caches never share results', async () => {
  const cache = createResourceCache<string>(),
    work = deferred<string>();
  let calls = 0;
  const aborts: AbortSignal[] = [];
  const options = {
    params: () => 1,
    policy: { cache: { key: (p: number) => `account/${p}`, scope: cache, maxAgeMs: 1000 } },
    loader: ({ abortSignal }: { abortSignal: AbortSignal }) => {
      calls++;
      aborts.push(abortSignal);
      return work.promise;
    },
  };
  const a = resource(options),
    b = resource(options);
  const one = a.preload(),
    two = b.preload();
  await turn();
  expect(calls).toBe(1);
  a.cancel();
  expect((await one).status).toBe('cancelled');
  expect(aborts[0].aborted).toBe(false);
  work.resolve('Alice');
  expect(await two).toEqual({ status: 'success', value: 'Alice' });
  expect((await a.preload()).status).toBe('success');
  expect(calls).toBe(1);
  const other = resource({
    ...options,
    policy: { cache: { ...options.policy.cache, scope: createResourceCache<string>() } },
    loader: () => 'Bob',
  });
  expect(await other.preload()).toEqual({ status: 'success', value: 'Bob' });
  expect(b.value()).toBe('Alice');
  cache.clear();
  await b.preload();
  expect(calls).toBe(2);
  const orphan = resource({
    ...options,
    policy: { cache: { ...options.policy.cache, maxAgeMs: 0 } },
    loader: ({ abortSignal }) => {
      aborts.push(abortSignal);
      return new Promise<string>(() => {});
    },
  });
  const run = orphan.preload();
  await turn();
  orphan.dispose();
  expect((await run).status).toBe('cancelled');
  expect(aborts.at(-1)?.aborted).toBe(true);
  a.dispose();
  b.dispose();
  other.dispose();
});

test('bounded retry, superseded backoff, debounced parameter changes and explicit mutation invocation', async () => {
  let tries = 0;
  const value = signal(0);
  const r = resource({
    params: value,
    policy: { maxAttempts: 3, retryDelayMs: () => 1, debounceMs: 5 },
    loader: ({ params }) => {
      if (++tries < 3) throw Error('offline');
      return params;
    },
  });
  r.activate();
  value.set(1);
  value.set(2);
  await Bun.sleep(25);
  expect(tries).toBe(3);
  expect(r.value()).toBe(2);
  r.dispose();
  const started = deferred<void>();
  let count = 0;
  const retry = resource({
    params: () => 1,
    policy: { maxAttempts: 3, retryDelayMs: () => 100 },
    loader: () => {
      count++;
      started.resolve();
      throw Error('failed');
    },
  });
  const run = retry.preload();
  await started.promise;
  retry.cancel();
  expect((await run).status).toBe('cancelled');
  expect(count).toBe(1);
  const seen: string[] = [];
  const mutate = action((amount: number, { idempotencyKey }) => {
    seen.push(`${amount}:${idempotencyKey}`);
    return amount;
  });
  expect(await mutate(2, { idempotencyKey: 'user-save-1' })).toBe(2);
  expect(seen).toEqual(['2:user-save-1']);
  retry.dispose();
});

test('preload transfer requires matching scope, parameter key, version, age and codec', async () => {
  const transfer: ResourceTransferPolicy<number, string> = {
    scope: 'app/a/editor',
    key: (p) => `invoices/${p}`,
    version: '1',
    maxAgeMs: 10000,
    encode: (s) => s,
    decode: (v) => {
      if (typeof v !== 'string') throw Error('invalid transfer');
      return v;
    },
  };
  const p = signal(1);
  const server = resource({ params: p, loader: () => 'rendered', transfer });
  await server.preload();
  const record = server.transfer();
  if (!record) throw Error('No transfer');
  let calls = 0;
  const client = resource({
    params: p,
    loader: () => {
      calls++;
      return 'live';
    },
    transfer,
  });
  for (const wrong of [
    { scope: 'other' },
    { key: 'invoices/2' },
    { version: '2' },
    { loadedAt: 0 },
  ])
    expect(client.seed({ ...record, ...wrong })).toBe(false);
  expect(() => client.seed({ ...record, payload: {} })).toThrow('invalid transfer');
  expect(client.seed(record)).toBe(true);
  client.activate();
  await turn();
  expect(calls).toBe(0);
  expect(client.value()).toBe('rendered');
  p.set(2);
  await turn();
  expect(client.value()).toBe('live');
  expect(calls).toBe(1);
  server.dispose();
  client.dispose();
});

test('a cancelled standalone preload settles even when its loader ignores abort', async () => {
  const p = signal(0),
    started = deferred<void>();
  const r = resource({
    params: p,
    loader: () => {
      started.resolve();
      return new Promise<number>(() => {});
    },
  });
  const run = r.preload();
  await started.promise;
  p.set(1);
  expect(await run).toEqual({ status: 'cancelled' });
  expect(r.status()).toBe('cancelled');
  r.dispose();
});
test('expired cache entries reload and ordinary loader errors remain visible with the last good value', async () => {
  const cache = createResourceCache<number>(),
    p = signal(0);
  let attempts = 0;
  const r = resource({
    params: p,
    policy: { cache: { scope: cache, maxAgeMs: 4, key: () => 'test' } },
    loader: () => ++attempts,
  });
  expect(await r.preload()).toEqual({ status: 'success', value: 1 });
  await Bun.sleep(10);
  expect(await r.preload()).toEqual({ status: 'success', value: 2 });
  r.dispose();
  let fail = false;
  const bad = resource({
    params: p,
    loader: () => {
      if (fail) throw Error('unavailable');
      return 8;
    },
  });
  await bad.preload();
  fail = true;
  expect((await bad.preload()).status).toBe('error');
  expect(bad.error()).toBeInstanceOf(Error);
  expect(bad.value()).toBe(8);
  bad.dispose();
});

test('refresh starts a new load instead of joining one already in flight', async () => {
  const cache = createResourceCache<string>();
  let data = 'old';
  let calls = 0;
  const options = {
    params: () => 1,
    policy: { cache: { key: (p: number) => `row/${p}`, scope: cache, maxAgeMs: 1000 } },
    loader: async () => {
      calls++;
      const seen = data;
      await new Promise((resolve) => setTimeout(resolve, 10));
      return seen;
    },
  };
  const first = resource(options),
    second = resource(options);
  const joined = first.preload();
  second.activate();
  await turn();
  data = 'new';
  expect(await second.refresh()).toEqual({ status: 'success', value: 'new' });
  expect(await joined).toEqual({ status: 'success', value: 'old' });
  expect(calls).toBe(2);
  second.dispose();
});

test("a loader's own AbortError is an error, not a cancellation", async () => {
  const failing = resource({
    params: () => 1,
    loader: async () => {
      throw new DOMException('upstream gave up', 'AbortError');
    },
  });
  const result = await failing.preload();
  expect(result.status).toBe('error');
});
