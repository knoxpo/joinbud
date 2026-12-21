// B-10: the same invoice list rendered two ways, driven by bench/run.ts.
//   baseline: idiomatic React. Rows in state, memoised row components, total reduced in render.
//   delta:    a Delta collection. Each row reads its own row signal, the total reads a
//             maintained sum.
// Same DOM, same updates, same visible result.
import { collection } from '@joinbud/delta/collections';
import { memo, StrictMode, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { useDeltaRow, useDeltaValue } from '../src/index.ts';

interface Line {
  id: number;
  quantity: number;
  price: number;
}
const lines = (count: number): Line[] =>
  Array.from({ length: count }, (_, id) => ({
    id,
    quantity: 1 + (id % 9),
    price: 100 + (id % 37),
  }));
const amount = (line: Line) => line.quantity * line.price;
let rendered = 0;

const BaselineRow = memo(function BaselineRow({ line }: { line: Line }) {
  rendered++;
  return <li>{amount(line)}</li>;
});
let setRows: (update: (rows: Line[]) => Line[]) => void = () => {};
function Baseline({ initial }: { initial: Line[] }) {
  const [rows, set] = useState(initial);
  setRows = set;
  rendered++;
  return (
    <>
      <output id="total">{rows.reduce((sum, line) => sum + amount(line), 0)}</output>
      <ul>
        {rows.map((line) => (
          <BaselineRow key={line.id} line={line} />
        ))}
      </ul>
    </>
  );
}

let items = collection({ key: (line: Line) => line.id });
let total = items.sum(amount);
function DeltaRow({ id }: { id: number }) {
  const line = useDeltaRow(items, id);
  rendered++;
  return <li>{line ? amount(line) : ''}</li>;
}
// The same through a row signal, for comparison: a signal is created for every row.
function SignalRow({ id }: { id: number }) {
  const line = useDeltaValue(items.row(id));
  rendered++;
  return <li>{line ? amount(line) : ''}</li>;
}
function DeltaTotal() {
  rendered++;
  return <output id="total">{useDeltaValue(total)}</output>;
}
function Delta({ count, signals }: { count: number; signals: boolean }) {
  const Row = signals ? SignalRow : DeltaRow;
  return (
    <>
      <DeltaTotal />
      <ul>
        {Array.from({ length: count }, (_, id) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the index is the row id.
          <Row key={id} id={id} />
        ))}
      </ul>
    </>
  );
}

// The same list rendered from one subscription: the parent reads `snapshot`, rows are
// memoised on the row object (unchanged rows keep their identity), the total is maintained.
const SnapshotRow = memo(function SnapshotRow({ line }: { line: Line }) {
  rendered++;
  return <li>{amount(line)}</li>;
});
function DeltaSnapshot() {
  const rows = useDeltaValue(items.snapshot);
  rendered++;
  return (
    <>
      <DeltaTotal />
      <ul>
        {rows.map((line) => (
          <SnapshotRow key={line.id} line={line} />
        ))}
      </ul>
    </>
  );
}

// React's own price for one external-store subscription per row, with a store that does
// nothing: the floor under any per-row subscription, whatever the state library.
const idle = () => () => {};
function FloorRow({ line }: { line: Line }) {
  const row = useSyncExternalStore(idle, () => line);
  rendered++;
  return <li>{amount(row)}</li>;
}
function Floor({ initial }: { initial: Line[] }) {
  return (
    <>
      <output id="total">0</output>
      <ul>
        {initial.map((line) => (
          <FloorRow key={line.id} line={line} />
        ))}
      </ul>
    </>
  );
}

const container = document.getElementById('root') as HTMLElement;
const quantile = (sorted: number[], q: number) =>
  sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] as number;

type Kind = 'baseline' | 'delta' | 'delta-signal' | 'delta-snapshot' | 'floor';
function measure(kind: Kind, count: number, updates: number) {
  const initial = lines(count);
  // Start every measurement from a collected heap, so one variant's garbage is not
  // charged to the next.
  (globalThis as { gc?: () => void }).gc?.();
  let root: Root | undefined;
  let update: (id: number, quantity: number) => void;
  const viaDelta = kind.startsWith('delta');
  if (kind === 'floor') update = () => {};
  else if (viaDelta) {
    items = collection({ key: (line: Line) => line.id, initial });
    total = items.sum(amount);
    update = (id, quantity) => items.patch(id, { quantity });
  } else
    update = (id, quantity) =>
      setRows((rows) => rows.map((line) => (line.id === id ? { ...line, quantity } : line)));
  const mountStart = performance.now();
  flushSync(() => {
    root = createRoot(container);
    root.render(
      kind === 'delta' ? (
        <Delta count={count} signals={false} />
      ) : kind === 'delta-signal' ? (
        <Delta count={count} signals={true} />
      ) : kind === 'delta-snapshot' ? (
        <DeltaSnapshot />
      ) : kind === 'floor' ? (
        <Floor initial={initial} />
      ) : (
        <Baseline initial={initial} />
      ),
    );
  });
  const mountMs = performance.now() - mountStart;
  if (container.querySelectorAll('li').length !== count)
    throw new Error('mount was not synchronous');
  const times: number[] = [];
  rendered = 0;
  for (let step = 0; step < updates; step++) {
    const id = (step * 7919) % count;
    const start = performance.now();
    flushSync(() => update(id, 10 + (step % 50)));
    times.push(performance.now() - start);
  }
  const text = document.getElementById('total')?.textContent;
  const perUpdate = rendered / updates;
  root?.unmount();
  if (viaDelta) items.dispose();
  times.sort((a, b) => a - b);
  return {
    mountMs,
    p50: quantile(times, 0.5),
    p95: quantile(times, 0.95),
    p99: quantile(times, 0.99),
    componentsRenderedPerUpdate: perUpdate,
    total: text,
  };
}

// Development React renders twice under Strict Mode; production does not.
let probed = 0;
function Probe() {
  probed++;
  return null;
}
function production() {
  probed = 0;
  const root = createRoot(document.createElement('div'));
  flushSync(() =>
    root.render(
      <StrictMode>
        <Probe />
      </StrictMode>,
    ),
  );
  root.unmount();
  return probed === 1;
}

const bench = { measure, production };
(globalThis as unknown as { deltaBench: typeof bench }).deltaBench = bench;
export type Bench = typeof bench;
