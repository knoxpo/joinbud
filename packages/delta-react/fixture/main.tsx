// Browser fixture for @joinbud/delta-react, driven by fixture/run.ts through `window.deltaReact`.
import { batch, computed, signal } from '@joinbud/delta';
import { collection } from '@joinbud/delta/collections';
import { Component, type ReactNode, StrictMode, Suspense, useEffect, useState } from 'react';
import { createRoot, hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import {
  useDeltaEffect,
  useDeltaRow,
  useDeltaScope,
  useDeltaSignal,
  useDeltaValue,
  useHostListener,
} from '../src/index.ts';

interface Line {
  id: number;
  quantity: number;
}
const ROWS = 100;
const items = collection({
  key: (row: Line) => row.id,
  initial: Array.from({ length: ROWS }, (_, id) => ({ id, quantity: id })),
});
const total = items.sum((row) => row.quantity);
const fail = signal(false);
const risky = computed(() => {
  if (fail()) throw new Error('derived failure');
  return 'fine';
});

const commits = new Map<string, number>();
const committed = (name: string) => {
  commits.set(name, (commits.get(name) ?? 0) + 1);
};
const calls = {
  predicate: 0,
  abandoned: 0,
  effect: [] as number[],
  cleanups: 0,
  keys: [] as string[],
};

function Row({ id }: { id: number }) {
  // Even rows through the row hook, odd rows through a row signal: both must be selective.
  const viaHook = useDeltaRow(items, id % 2 ? -1 : id);
  const viaSignal = useDeltaValue(items.row(id % 2 ? id : -1));
  const row = viaHook ?? viaSignal;
  useEffect(() => committed(`row ${id}`));
  return <li data-row={id}>{row?.quantity}</li>;
}

function Total() {
  const value = useDeltaValue(total);
  useEffect(() => committed('total'));
  return <output id="total">{value}</output>;
}

// A view created in the component's scope: released when the component goes away.
function BigRows() {
  const scope = useDeltaScope();
  const [big] = useState(() =>
    scope.run(() =>
      items.filter((row) => {
        calls.predicate++;
        return row.quantity >= 50;
      }),
    ),
  );
  const count = useDeltaValue(big.size);
  useEffect(() => committed('big'));
  return <output id="big">{count}</output>;
}

function Local() {
  const clicks = useDeltaSignal(0);
  const value = useDeltaValue(clicks);
  // `event` is a KeyboardEvent; the handler must see the latest `value`.
  useHostListener('document', 'keydown', (event) => {
    const key: string = event.key;
    calls.keys.push(`${key}${value}`);
  });
  useDeltaEffect(() => {
    calls.effect.push(clicks());
    return () => {
      calls.cleanups++;
    };
  });
  return (
    <button id="local" type="button" onClick={() => clicks.update((n) => n + 1)}>
      {value}
    </button>
  );
}

function Risky() {
  return <span id="risky">{useDeltaValue(risky)}</span>;
}

class Boundary extends Component<{ children: ReactNode }, { message: string | undefined }> {
  state = { message: undefined as string | undefined };
  static getDerivedStateFromError(error: Error) {
    return { message: error.message };
  }
  render() {
    return this.state.message ? (
      <span id="risky">failed: {this.state.message}</span>
    ) : (
      this.props.children
    );
  }
}

function App() {
  return (
    <>
      <Total />
      <BigRows />
      <Local />
      <Boundary>
        <Risky />
      </Boundary>
      <ul>
        {Array.from({ length: ROWS }, (_, id) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the index is the row id.
          <Row key={id} id={id} />
        ))}
      </ul>
    </>
  );
}

// Rendered but never committed: its sibling suspends forever on the first render.
function Abandoned() {
  const scope = useDeltaScope();
  const [view] = useState(() =>
    scope.run(() =>
      items.filter((row) => {
        calls.abandoned++;
        return row.quantity > 0;
      }),
    ),
  );
  return <output>{useDeltaValue(view.size)}</output>;
}
const never = new Promise<never>(() => {});
function Never(): ReactNode {
  throw never;
}

const container = document.getElementById('root') as HTMLElement;
let root: Root | undefined;
const errors: string[] = [];
const tree = (strict: boolean) =>
  strict ? (
    <StrictMode>
      <App />
    </StrictMode>
  ) : (
    <App />
  );
const settle = () => new Promise<void>((done) => setTimeout(done, 20));

const fixture = {
  async mount(strict: boolean) {
    root = createRoot(container);
    root.render(tree(strict));
    await settle();
  },
  async unmount() {
    root?.unmount();
    root = undefined;
    await settle();
  },
  async hydrate() {
    container.innerHTML = renderToString(<App />);
    const server = container.innerHTML;
    root = hydrateRoot(container, <App />, {
      onRecoverableError: (error) => errors.push(String(error)),
    });
    await settle();
    return { server, client: container.innerHTML };
  },
  async abandon() {
    const host = document.createElement('div');
    const abandoned = createRoot(host);
    abandoned.render(
      <Suspense fallback={<i>waiting</i>}>
        <Abandoned />
        <Never />
      </Suspense>,
    );
    await settle();
    const text = host.textContent;
    abandoned.unmount();
    await settle();
    return text;
  },
  async collect() {
    for (let round = 0; round < 10; round++) {
      (globalThis as unknown as { gc(): void }).gc();
      await settle();
    }
  },
  async act(change: () => void) {
    change();
    await settle();
  },
  patch: (id: number, quantity: number) => fixture.act(() => items.patch(id, { quantity })),
  patchMany: (ids: number[], quantity: number) =>
    fixture.act(() =>
      batch(() => {
        for (const id of ids) items.patch(id, { quantity });
      }),
    ),
  setFail: (value: boolean) => fixture.act(() => fail.set(value)),
  click: () => fixture.act(() => (document.getElementById('local') as HTMLElement).click()),
  key: (key: string) => void document.dispatchEvent(new KeyboardEvent('keydown', { key })),
  text: (selector: string) => document.querySelector(selector)?.textContent ?? null,
  commits: () => Object.fromEntries(commits),
  calls: () => ({ ...calls, effect: [...calls.effect], keys: [...calls.keys] }),
  errors: () => [...errors],
};
(globalThis as unknown as { deltaReact: typeof fixture }).deltaReact = fixture;
export type Fixture = typeof fixture;
