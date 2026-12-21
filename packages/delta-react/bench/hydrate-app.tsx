// B-13: one invoice list four ways, for server rendering (in Bun) and hydration (in Chrome).
import { collection, type ReadonlyCollection } from '@joinbud/delta/collections';
import { memo, type ReactElement, useSyncExternalStore } from 'react';
import { useDeltaRow, useDeltaValue } from '../src/index.ts';

export interface Line {
  id: number;
  quantity: number;
  price: number;
}
export const lines = (count: number): Line[] =>
  Array.from({ length: count }, (_, id) => ({
    id,
    quantity: 1 + (id % 9),
    price: 100 + (id % 37),
  }));
const amount = (line: Line) => line.quantity * line.price;
export type Kind = 'plain' | 'delta-row' | 'delta-snapshot' | 'floor';

const PlainRow = memo(function PlainRow({ line }: { line: Line }) {
  return <li>{amount(line)}</li>;
});
function Plain({ rows }: { rows: Line[] }) {
  return (
    <>
      <output>{rows.reduce((sum, line) => sum + amount(line), 0)}</output>
      <ul>
        {rows.map((line) => (
          <PlainRow key={line.id} line={line} />
        ))}
      </ul>
    </>
  );
}

type Items = ReadonlyCollection<Line, number>;
function Total({ total }: { total: ReturnType<Items['sum']> }) {
  return <output>{useDeltaValue(total)}</output>;
}
function DeltaRow({ items, id }: { items: Items; id: number }) {
  const line = useDeltaRow(items, id);
  return <li>{line ? amount(line) : ''}</li>;
}
function ByRow({
  items,
  total,
  count,
}: {
  items: Items;
  total: ReturnType<Items['sum']>;
  count: number;
}) {
  return (
    <>
      <Total total={total} />
      <ul>
        {Array.from({ length: count }, (_, id) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the index is the row id.
          <DeltaRow key={id} items={items} id={id} />
        ))}
      </ul>
    </>
  );
}
function BySnapshot({ items, total }: { items: Items; total: ReturnType<Items['sum']> }) {
  const rows = useDeltaValue(items.snapshot);
  return (
    <>
      <Total total={total} />
      <ul>
        {rows.map((line) => (
          <PlainRow key={line.id} line={line} />
        ))}
      </ul>
    </>
  );
}

// React's own cost of one external-store subscription per row, with a store that does
// nothing: the floor under any per-row subscription, whatever the state library.
const noop = () => () => {};
function FloorRow({ items, id }: { items: Items; id: number }) {
  const line = useSyncExternalStore(
    noop,
    () => items.get(id),
    () => items.get(id),
  );
  return <li>{line ? amount(line) : ''}</li>;
}
function Variant({
  items,
  total,
  count,
  Row,
}: {
  items: Items;
  total: ReturnType<Items['sum']>;
  count: number;
  Row: (p: { items: Items; id: number }) => ReactElement;
}) {
  return (
    <>
      <Total total={total} />
      <ul>
        {Array.from({ length: count }, (_, id) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the index is the row id.
          <Row key={id} items={items} id={id} />
        ))}
      </ul>
    </>
  );
}
const ROWS = { floor: FloorRow } as const;

/** The element to render for `kind`, built on fresh state. */
export function app(kind: Kind, count: number): ReactElement {
  const rows = lines(count);
  if (kind === 'plain') return <Plain rows={rows} />;
  const items = collection({ key: (line: Line) => line.id, initial: rows });
  const total = items.sum(amount);
  if (kind in ROWS)
    return (
      <Variant items={items} total={total} count={count} Row={ROWS[kind as keyof typeof ROWS]} />
    );
  return kind === 'delta-row' ? (
    <ByRow items={items} total={total} count={count} />
  ) : (
    <BySnapshot items={items} total={total} />
  );
}
