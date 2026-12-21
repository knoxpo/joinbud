import { expect, test } from 'bun:test';
import { computed, signal } from '@joinbud/delta';
import { collection } from '@joinbud/delta/collections';
import { inspect } from '@joinbud/delta/devtools';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { useDeltaRow, useDeltaSignal, useDeltaValue } from './index.ts';

test('A-45 A-50: server rendering reads Delta state and subscribes to nothing', () => {
  const items = collection({
    key: (row: { id: string; quantity: number }) => row.id,
    initial: [
      { id: 'A', quantity: 2 },
      { id: 'B', quantity: 3 },
    ],
  });
  const total = items.sum((row) => row.quantity);
  const label = computed(() => `total ${total()}`);
  function Row({ id }: { id: string }) {
    return h('li', null, useDeltaRow(items, id)?.quantity);
  }
  function Local() {
    return h('i', null, useDeltaValue(useDeltaSignal(7)));
  }
  function App() {
    return h(
      'div',
      null,
      h('b', null, useDeltaValue(label)),
      h(Row, { id: 'A' }),
      h(Row, { id: 'B' }),
      h(Local, null),
    );
  }
  expect(renderToString(h(App, null))).toBe(
    '<div><b>total 5</b><li>2</li><li>3</li><i>7</i></div>',
  );
  expect(inspect(label).observed).toBe(false);
  expect(inspect(total).observed).toBe(false);
});

test('A-46: interleaved server renders of separate requests do not see each other', async () => {
  function Name({ source }: { source: ReturnType<typeof signal<string>> }) {
    return h('b', null, useDeltaValue(source));
  }
  const html = await Promise.all(
    Array.from({ length: 20 }, async (_, index) => {
      const name = signal('anonymous');
      await Promise.resolve();
      name.set(`user${index}`);
      return renderToString(h(Name, { source: name }));
    }),
  );
  for (const [index, markup] of html.entries()) expect(markup).toBe(`<b>user${index}</b>`);
});
