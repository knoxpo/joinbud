import { expect, test } from 'bun:test';
import { computed, type ReadonlySignal, signal } from '@joinbud/delta';
import { collection } from '@joinbud/delta/collections';
import { store } from '@joinbud/delta/store';
import { renderToString } from 'react-dom/server';
import { useDeltaSignal, useDeltaValue } from './index.ts';

function Local() {
  return <i>{useDeltaValue(useDeltaSignal(7))}</i>;
}

const live = signal('client');
function Fixed() {
  return <b>{useDeltaValue(live, () => 'server')}</b>;
}

function Value({ source }: { source: ReadonlySignal<unknown> }) {
  return <b>{String(useDeltaValue(source))}</b>;
}

test('A-50: server rendering reads signals, fields and aggregates without a DOM', () => {
  const invoice = store({ taxBasisPoints: 1800 });
  const items = collection({ key: (row: { id: string; amount: number }) => row.id });
  items.insert({ id: 'A', amount: 20_000 });
  const subtotal = items.sum((row) => row.amount);
  const tax = computed(() => (subtotal() * invoice.field('taxBasisPoints')()) / 10_000);
  expect(
    renderToString(
      <>
        <Value source={invoice.field('taxBasisPoints')} />
        <Value source={items.size} />
        <Value source={tax} />
        <Local />
      </>,
    ),
  ).toBe('<b>1800</b><b>1</b><b>3600</b><i>7</i>');
});

test('A-46: interleaved server renders of separate requests do not see each other', async () => {
  async function request(user: string) {
    const name = signal('anonymous');
    await Promise.resolve();
    name.set(user);
    await Promise.resolve();
    return renderToString(<Value source={name} />);
  }
  const html = await Promise.all(Array.from({ length: 20 }, (_, index) => request(`user${index}`)));
  for (const [index, markup] of html.entries()) expect(markup).toBe(`<b>user${index}</b>`);
});

test('a server snapshot overrides the current value during server rendering', () => {
  expect(renderToString(<Fixed />)).toBe('<b>server</b>');
});
