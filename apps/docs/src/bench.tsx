import { useSignalValue } from '@joinbud/react';
import { computed, type ReadonlySignal, signal, type WritableSignal } from '@joinbud/signals';
import * as preact from '@preact/signals-core';
import { type ReactNode, version as reactVersion, useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { createStore, useStore } from 'zustand';
import { type Strategy, strategies, usePreact } from './counting';

/*
 * A timing benchmark that runs in the visitor's browser: a list of ROWS rows with a total, built
 * four ways. Each library gets a fresh root in a hidden container; every update changes one row
 * and is flushed synchronously, so the time covers React's render and commit for that update.
 */

const ROWS = 1000;
const WARMUP = 10;
const SAMPLES = 40;
/** Updates timed together per sample: one update is close to the browser's 0.1ms clock tick. */
const BATCH = 10;

export interface Result {
  median: number;
  renders: number;
}
/** Results shared by every Benchmark on the page, so a run in one shows in all. */
const results = signal<Partial<Record<Strategy, Result>>>({});
const running = signal(false);

let renders = 0;
const ids = Array.from({ length: ROWS }, (_, index) => index);
const initial = () => Array.from({ length: ROWS }, (_, index) => index % 5);

function Row({ index, qty }: { index: number; qty: number }) {
  renders += 1;
  return (
    <li>
      Item {index} × {qty}
    </li>
  );
}
function Total({ value }: { value: number }) {
  renders += 1;
  return <p>Total {value}</p>;
}

interface Harness {
  view: () => ReactNode;
  update: (index: number) => void;
}

// Each library's state lives at module scope and is replaced before each run, so components
// can be declared once at the top level.

let setPlainRows: (update: (rows: number[]) => number[]) => void = () => {};
function PlainApp() {
  const [rows, setRows] = useState(initial);
  setPlainRows = setRows;
  renders += 1;
  return (
    <>
      <ul>
        {rows.map((qty, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: Rows are positions in a fixed list.
          <Row key={index} index={index} qty={qty} />
        ))}
      </ul>
      <Total value={rows.reduce((sum, qty) => sum + qty, 0)} />
    </>
  );
}
const plain = (): Harness => ({
  view: () => <PlainApp />,
  update: (index) => setPlainRows((rows) => rows.map((qty, at) => (at === index ? qty + 1 : qty))),
});

interface RowsState {
  rows: number[];
}
let rowStore = createStore<RowsState>(() => ({ rows: [] }));
const sumRows = (state: RowsState) => state.rows.reduce((acc, qty) => acc + qty, 0);
function ZustandRow({ index }: { index: number }) {
  return <Row index={index} qty={useStore(rowStore, (state) => state.rows[index])} />;
}
function ZustandTotal() {
  return <Total value={useStore(rowStore, sumRows)} />;
}
const zustand = (): Harness => {
  rowStore = createStore<RowsState>(() => ({ rows: initial() }));
  const list = ids.map((id) => <ZustandRow key={id} index={id} />);
  return {
    view: () => (
      <>
        <ul>{list}</ul>
        <ZustandTotal />
      </>
    ),
    update: (index) =>
      rowStore.setState((state) => ({
        rows: state.rows.map((qty, at) => (at === index ? qty + 1 : qty)),
      })),
  };
};

let preactRows: preact.Signal<number>[] = [];
let preactTotal: preact.ReadonlySignal<number> = preact.computed(() => 0);
function PreactRow({ index }: { index: number }) {
  return <Row index={index} qty={usePreact(preactRows[index])} />;
}
function PreactTotal() {
  return <Total value={usePreact(preactTotal)} />;
}
const preactSignals = (): Harness => {
  const rows = initial().map((qty) => preact.signal(qty));
  preactRows = rows;
  preactTotal = preact.computed(() => rows.reduce((acc, qty) => acc + qty.value, 0));
  const list = ids.map((id) => <PreactRow key={id} index={id} />);
  return {
    view: () => (
      <>
        <ul>{list}</ul>
        <PreactTotal />
      </>
    ),
    update: (index) => {
      rows[index].value += 1;
    },
  };
};

let joinbudRows: WritableSignal<number>[] = [];
let joinbudTotal: ReadonlySignal<number> = computed(() => 0);
function JoinbudRow({ index }: { index: number }) {
  return <Row index={index} qty={useSignalValue(joinbudRows[index])} />;
}
function JoinbudTotal() {
  return <Total value={useSignalValue(joinbudTotal)} />;
}
const joinbud = (): Harness => {
  const rows = initial().map((qty) => signal(qty));
  joinbudRows = rows;
  joinbudTotal = computed(() => rows.reduce((acc, qty) => acc + qty(), 0));
  const list = ids.map((id) => <JoinbudRow key={id} index={id} />);
  return {
    view: () => (
      <>
        <ul>{list}</ul>
        <JoinbudTotal />
      </>
    ),
    update: (index) => rows[index].update((qty) => qty + 1),
  };
};

const harnesses: Record<Strategy, () => Harness> = {
  plain,
  zustand,
  preact: preactSignals,
  joinbud,
};

const pause = () => new Promise((resolve) => setTimeout(resolve, 0));

async function run() {
  if (running.peek()) return;
  running.set(true);
  results.set({});
  const host = document.createElement('div');
  host.style.cssText = 'position:absolute;left:-99999px;top:0;width:400px';
  host.setAttribute('aria-hidden', 'true');
  document.body.append(host);
  try {
    for (const { id } of strategies) {
      const harness = harnesses[id]();
      const root = createRoot(host);
      flushSync(() => root.render(harness.view()));
      const times: number[] = [];
      let counted = 0;
      for (let step = 0; step < WARMUP + SAMPLES; step++) {
        renders = 0;
        const start = performance.now();
        for (let update = 0; update < BATCH; update++)
          flushSync(() => harness.update(((step * BATCH + update) * 37) % ROWS));
        const time = (performance.now() - start) / BATCH;
        if (step >= WARMUP) {
          times.push(time);
          counted = renders / BATCH;
        }
        if (step % 10 === 9) await pause();
      }
      root.unmount();
      times.sort((a, b) => a - b);
      results.set({
        ...results.peek(),
        [id]: { median: times[Math.floor(times.length / 2)], renders: counted },
      });
      await pause();
    }
  } finally {
    host.remove();
    running.set(false);
  }
}

/** Runs the benchmark on request and shows the medians, with one bar per library. */
export function Benchmark({ compact = false }: { compact?: boolean }) {
  const data = useSignalValue(results);
  const busy = useSignalValue(running);
  const max = Math.max(0.001, ...Object.values(data).map((entry) => entry?.median ?? 0));
  return (
    <div>
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={run}
          disabled={busy}
          className="bg-fd-primary px-3.5 py-2 text-xs font-semibold text-fd-primary-foreground transition hover:opacity-90 disabled:opacity-60"
        >
          {busy ? 'Running…' : Object.keys(data).length ? 'Run again' : 'Run in your browser'}
        </button>
        <p className="min-w-0 flex-1 basis-56 text-xs text-fd-muted-foreground">
          Update one row of a {ROWS.toLocaleString('en')}-row list with a total. Median render and
          commit time per update, over {SAMPLES * BATCH} updates; lower is better.
        </p>
      </div>
      <div className={compact ? 'mt-4' : 'mt-5'}>
        <div className="grid grid-cols-[6.5rem_1fr_4.5rem_4rem] gap-3 pb-1 text-[10px] tracking-wide text-fd-muted-foreground uppercase">
          <span />
          <span />
          <span className="text-end">Time</span>
          <span className="text-end">Renders</span>
        </div>
        {strategies.map((entry) => {
          const result = data[entry.id];
          return (
            <div
              key={entry.id}
              className="grid grid-cols-[6.5rem_1fr_4.5rem_4rem] items-center gap-3 py-1 text-sm"
            >
              <span
                className={entry.id === 'joinbud' ? 'font-semibold' : 'text-fd-muted-foreground'}
              >
                {entry.label}
              </span>
              <span className="h-2.5 bg-fd-secondary">
                <span
                  className="jb-bar block h-full"
                  style={{
                    width: result ? `${Math.max(2, (result.median / max) * 100)}%` : '0%',
                    background: entry.tone,
                  }}
                />
              </span>
              <span className="text-end font-mono tabular-nums">
                {result ? `${result.median.toFixed(3)} ms` : busy ? '…' : '–'}
              </span>
              <span className="text-end font-mono text-fd-muted-foreground tabular-nums">
                {result ? result.renders.toLocaleString('en') : '–'}
              </span>
            </div>
          );
        })}
      </div>
      <p className="mt-3 text-[11px] text-fd-muted-foreground">
        Measured on this device with React {reactVersion} as this page ships it; development builds
        are several times slower. Renders: components React rendered for one update.
      </p>
    </div>
  );
}
