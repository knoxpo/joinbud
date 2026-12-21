import { expect, test } from 'bun:test';
import { __jbDecorate } from '@joinbud/decorators';
import { cache, clearCache } from './index.ts';

const site = { kind: 'function', name: 'load', module: 'src/load.ts' } as const;

test('@cache shares in-flight calls and keeps results per key', async () => {
  let calls = 0;
  const load = __jbDecorate(
    async (id: string) => {
      calls++;
      await Bun.sleep(5);
      return `user ${id}`;
    },
    [cache()],
    site,
  );
  expect(await Promise.all([load('1'), load('1'), load('2')])).toEqual([
    'user 1',
    'user 1',
    'user 2',
  ]);
  expect(calls).toBe(2);
  expect(await load('1')).toBe('user 1');
  expect(calls).toBe(2);
  clearCache(load);
  await load('1');
  expect(calls).toBe(3);
});

test('@cache expires results after ttl, uses a custom key and does not keep failures', async () => {
  let calls = 0;
  const load = __jbDecorate(
    async (user: { id: string }, fail = false) => {
      calls++;
      if (fail) throw new Error('nope');
      return user.id;
    },
    [cache({ ttl: 10, key: (u) => u.id })],
    site,
  );
  await load({ id: 'a' });
  await load({ id: 'a' });
  expect(calls).toBe(1);
  await Bun.sleep(15);
  await load({ id: 'a' });
  expect(calls).toBe(2);
  await expect(load({ id: 'b' }, true)).rejects.toThrow('nope');
  await expect(load({ id: 'b' }, true)).rejects.toThrow('nope');
  expect(calls).toBe(4);
});
