import { expect, test } from 'bun:test';
import { batch, computed, signal } from '@joinbud/delta';
import { collection } from '@joinbud/delta/collections';
import { inspect } from '@joinbud/delta/devtools';
import { createSSRApp, effectScope, h, computed as vueComputed, watch } from 'vue';
import { renderToString } from 'vue/server-renderer';
import { toVueRef, toVueRow } from './index.ts';

test('A-45: a Vue ref follows a Delta signal and stops with its scope', () => {
  const count = signal(1);
  const scope = effectScope();
  const seen: number[] = [];
  const { doubled, ref } = scope.run(() => {
    const ref = toVueRef(count);
    const doubled = vueComputed(() => ref.value * 2);
    watch(doubled, (value) => seen.push(value), { flush: 'sync' });
    return { doubled, ref };
  }) as { doubled: { value: number }; ref: { value: number } };
  expect(doubled.value).toBe(2);
  count.set(5);
  expect(doubled.value).toBe(10);
  count.set(5);
  batch(() => {
    count.set(6);
    count.set(7);
  });
  expect(seen).toEqual([10, 14]);
  expect(() => {
    (ref as { value: number }).value = 3;
  }).toThrow('read-only');
  expect(inspect(count).observed).toBe(true);
  scope.stop();
  expect(inspect(count).observed).toBe(false);
  expect(() => toVueRef(count)).toThrow('needs a Vue scope');
});

test('A-45: rows and aggregates bridge; a failing computed rethrows and recovers', () => {
  const items = collection({ key: (row: { id: string; quantity: number }) => row.id });
  const total = items.sum((row) => row.quantity);
  const guarded = computed(() => {
    if (total() > 10) throw new Error('too many');
    return total();
  });
  const scope = effectScope();
  const refs = scope.run(() => ({
    total: toVueRef(total),
    guarded: toVueRef(guarded),
    row: toVueRow(items, 'A'),
  }));
  if (!refs) throw new Error('scope did not run');
  items.insert({ id: 'A', quantity: 4 });
  expect([refs.total.value, refs.guarded.value, refs.row.value?.quantity]).toEqual([4, 4, 4]);
  items.insert({ id: 'B', quantity: 40 });
  expect(() => refs.guarded.value).toThrow('too many');
  items.remove('B');
  expect(refs.guarded.value).toBe(4);
  items.remove('A');
  expect(refs.row.value).toBeUndefined();
  scope.stop();
});

test('A-46 A-50: server rendering reads Delta state and leaves no subscription behind', async () => {
  const shared = signal('shared');
  const html = await Promise.all(
    Array.from({ length: 20 }, async (_, index) => {
      const name = signal(`user${index}`);
      const app = createSSRApp({
        setup() {
          const a = toVueRef(name);
          const b = toVueRef(shared);
          return () => h('b', null, `${a.value} ${b.value}`);
        },
      });
      await Promise.resolve();
      return renderToString(app);
    }),
  );
  for (const [index, markup] of html.entries()) expect(markup).toBe(`<b>user${index} shared</b>`);
  expect(inspect(shared).observed).toBe(false);
});
