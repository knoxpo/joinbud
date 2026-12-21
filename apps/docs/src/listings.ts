/*
 * The playground's code listings: one complete file per scenario and library, imports included,
 * written as plain source. A line ending in `«name»` flashes when the value of that name changes
 * in the running demo; the marker is not shown.
 */
import type { Strategy } from './counting';

/** A code line, with the value it declares or reads when that line should flash on change. */
export type Line = [text: string, watches?: string];

const listing = (source: string): Line[] =>
  source
    .replace(/^\n/, '')
    .trimEnd()
    .split('\n')
    .map((line) => {
      const marker = / «(\w+)»$/.exec(line);
      return marker ? [line.slice(0, marker.index), marker[1]] : [line];
    });

const counter: Record<Strategy, Line[]> = {
  joinbud: listing(`
import { useSignalValue } from '@joinbud/react';
import { computed, signal } from '@joinbud/signals';
import { createRoot } from 'react-dom/client';

const count = signal(0); «count»
// Cached: recalculates only when count changes.
const double = computed(() => count() * 2); «double»

function Header() {
  return <h1>Counter</h1>;
}

function Display() {
  return <p>{useSignalValue(count)}</p>; «count»
}

function Double() {
  return <p>double {useSignalValue(double)}</p>; «double»
}

function Controls() {
  return (
    <div>
      <button onClick={() => count.update((n) => n - 1)}>−1</button>
      <button onClick={() => count.update((n) => n + 1)}>+1</button>
    </div>
  );
}

// App, Header and Controls never re-render: none of them reads a signal.
export function App() {
  return (
    <>
      <Header />
      <Display />
      <Double />
      <Controls />
    </>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
`),
  plain: listing(`
import { useState } from 'react';
import { createRoot } from 'react-dom/client';

function Header() {
  return <h1>Counter</h1>;
}

function Display({ value }: { value: number }) {
  return <p>{value}</p>;
}

function Double({ value }: { value: number }) {
  return <p>double {value}</p>;
}

function Controls({ onChange }: { onChange: (by: number) => void }) {
  return (
    <div>
      <button onClick={() => onChange(-1)}>−1</button>
      <button onClick={() => onChange(1)}>+1</button>
    </div>
  );
}

export function App() {
  const [count, setCount] = useState(0); «count»
  // Recomputed on every render of App.
  const double = count * 2; «count»
  // Every change re-renders App and all four children.
  return ( «count»
    <>
      <Header />
      <Display value={count} />
      <Double value={double} />
      <Controls onChange={(by) => setCount((n) => n + by)} />
    </>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
`),
  zustand: listing(`
import { createRoot } from 'react-dom/client';
import { create } from 'zustand';

interface CounterState {
  count: number;
  add: (by: number) => void;
}

const useCounter = create<CounterState>()((set) => ({
  count: 0, «count»
  add: (by) => set((state) => ({ count: state.count + by })),
}));

function Header() {
  return <h1>Counter</h1>;
}

function Display() {
  const count = useCounter((state) => state.count); «count»
  return <p>{count}</p>;
}

function Double() {
  // A selector, not a cached value: it runs again after every store change.
  const double = useCounter((state) => state.count * 2); «double»
  return <p>double {double}</p>;
}

function Controls() {
  const add = useCounter((state) => state.add);
  return (
    <div>
      <button onClick={() => add(-1)}>−1</button>
      <button onClick={() => add(1)}>+1</button>
    </div>
  );
}

export function App() {
  return (
    <>
      <Header />
      <Display />
      <Double />
      <Controls />
    </>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
`),
  preact: listing(`
import { computed, signal } from '@preact/signals-react';
import { useSignals } from '@preact/signals-react/runtime';
import { createRoot } from 'react-dom/client';

const count = signal(0); «count»
// Cached: recalculates only when count changes.
const double = computed(() => count.value * 2); «double»

function Header() {
  return <h1>Counter</h1>;
}

function Display() {
  useSignals();
  return <p>{count.value}</p>; «count»
}

function Double() {
  useSignals();
  return <p>double {double.value}</p>; «double»
}

function Controls() {
  return (
    <div>
      <button onClick={() => count.value--}>−1</button>
      <button onClick={() => count.value++}>+1</button>
    </div>
  );
}

export function App() {
  return (
    <>
      <Header />
      <Display />
      <Double />
      <Controls />
    </>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
`),
};

const cart: Record<Strategy, Line[]> = {
  joinbud: listing(`
import { useSignalValue } from '@joinbud/react';
import { computed, signal } from '@joinbud/signals';
import { createRoot } from 'react-dom/client';

// One signal per row, so changing a quantity touches only that row.
const items = [
  { name: 'Keyboard', price: 89, qty: signal(1) }, «qty»
  { name: 'Trackpad', price: 129, qty: signal(0) }, «qty»
  { name: 'Cable', price: 12, qty: signal(2) }, «qty»
];
type Item = (typeof items)[number];

const total = computed(() => «total»
  items.reduce((sum, item) => sum + item.price * item.qty(), 0), «total»
);

function Header() {
  return <h1>Cart</h1>;
}

function Row({ item }: { item: Item }) {
  const qty = useSignalValue(item.qty); «qty»
  return (
    <li>
      {item.name} × {qty}
      <button onClick={() => item.qty.update((n) => n + 1)}>+</button>
    </li>
  );
}

function List() {
  return (
    <ul>
      {items.map((item) => (
        <Row key={item.name} item={item} />
      ))}
    </ul>
  );
}

function Total() {
  return <p>Total {useSignalValue(total)}</p>; «total»
}

export function App() {
  return (
    <>
      <Header />
      <List />
      <Total />
    </>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
`),
  plain: listing(`
import { useState } from 'react';
import { createRoot } from 'react-dom/client';

interface Item {
  name: string;
  price: number;
  qty: number;
}

const products: Item[] = [
  { name: 'Keyboard', price: 89, qty: 1 },
  { name: 'Trackpad', price: 129, qty: 0 },
  { name: 'Cable', price: 12, qty: 2 },
];

function Header() {
  return <h1>Cart</h1>;
}

function Row({ item, onAdd }: { item: Item; onAdd: () => void }) {
  return (
    <li>
      {item.name} × {item.qty}
      <button onClick={onAdd}>+</button>
    </li>
  );
}

function List({ items, onAdd }: { items: Item[]; onAdd: (index: number) => void }) {
  return (
    <ul>
      {items.map((item, index) => (
        <Row key={item.name} item={item} onAdd={() => onAdd(index)} />
      ))}
    </ul>
  );
}

function Total({ value }: { value: number }) {
  return <p>Total {value}</p>;
}

export function App() {
  const [items, setItems] = useState(products); «qty»
  const total = items.reduce((sum, item) => sum + item.price * item.qty, 0); «qty»
  const add = (index: number) =>
    setItems((list) => list.map((item, i) => (i === index ? { ...item, qty: item.qty + 1 } : item)));
  // One quantity changes; App, the list, every row and the total re-render.
  return ( «qty»
    <>
      <Header />
      <List items={items} onAdd={add} />
      <Total value={total} />
    </>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
`),
  zustand: listing(`
import { createRoot } from 'react-dom/client';
import { create } from 'zustand';

const products = [
  { name: 'Keyboard', price: 89 },
  { name: 'Trackpad', price: 129 },
  { name: 'Cable', price: 12 },
];

interface CartState {
  qty: number[];
  add: (index: number) => void;
}

const useCart = create<CartState>()((set) => ({
  qty: [1, 0, 2], «qty»
  add: (index) => set((state) => ({ qty: state.qty.map((q, i) => (i === index ? q + 1 : q)) })),
}));

function Header() {
  return <h1>Cart</h1>;
}

function Row({ index }: { index: number }) {
  const qty = useCart((state) => state.qty[index]); «qty»
  const add = useCart((state) => state.add);
  return (
    <li>
      {products[index].name} × {qty}
      <button onClick={() => add(index)}>+</button>
    </li>
  );
}

function List() {
  return (
    <ul>
      {products.map((product, index) => (
        <Row key={product.name} index={index} />
      ))}
    </ul>
  );
}

function Total() {
  // Runs again after every store change, not only when a quantity changes.
  const total = useCart((state) => «total»
    state.qty.reduce((sum, q, i) => sum + products[i].price * q, 0), «total»
  );
  return <p>Total {total}</p>;
}

export function App() {
  return (
    <>
      <Header />
      <List />
      <Total />
    </>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
`),
  preact: listing(`
import { computed, signal } from '@preact/signals-react';
import { useSignals } from '@preact/signals-react/runtime';
import { createRoot } from 'react-dom/client';

// One signal per row, so changing a quantity touches only that row.
const items = [
  { name: 'Keyboard', price: 89, qty: signal(1) }, «qty»
  { name: 'Trackpad', price: 129, qty: signal(0) }, «qty»
  { name: 'Cable', price: 12, qty: signal(2) }, «qty»
];
type Item = (typeof items)[number];

const total = computed(() => «total»
  items.reduce((sum, item) => sum + item.price * item.qty.value, 0), «total»
);

function Header() {
  return <h1>Cart</h1>;
}

function Row({ item }: { item: Item }) {
  useSignals();
  return (
    <li>
      {item.name} × {item.qty.value} «qty»
      <button onClick={() => item.qty.value++}>+</button>
    </li>
  );
}

function List() {
  return (
    <ul>
      {items.map((item) => (
        <Row key={item.name} item={item} />
      ))}
    </ul>
  );
}

function Total() {
  useSignals();
  return <p>Total {total.value}</p>; «total»
}

export function App() {
  return (
    <>
      <Header />
      <List />
      <Total />
    </>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
`),
};

const form: Record<Strategy, Line[]> = {
  joinbud: listing(`
import { useSignalValue } from '@joinbud/react';
import { computed, signal } from '@joinbud/signals';
import { createRoot } from 'react-dom/client';

const validate = (text: string) =>
  text === '' ? 'Required' : /^\\S+@\\S+\\.\\S+$/.test(text) ? '' : 'Not an email address';

const email = signal(''); «email»
const error = computed(() => validate(email())); «error»
// Recomputes only when the message changes, not on every keystroke.
const valid = computed(() => error() === ''); «valid»

function Header() {
  return <h1>Newsletter</h1>;
}

function Field() {
  const value = useSignalValue(email); «email»
  return <input value={value} onChange={(event) => email.set(event.target.value)} />;
}

function Hint() {
  return <p>{useSignalValue(error)}</p>; «error»
}

function Submit() {
  return <button disabled={!useSignalValue(valid)}>Subscribe</button>; «valid»
}

export function App() {
  return (
    <form onSubmit={(event) => event.preventDefault()}>
      <Header />
      <Field />
      <Hint />
      <Submit />
    </form>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
`),
  plain: listing(`
import { useState } from 'react';
import { createRoot } from 'react-dom/client';

const validate = (text: string) =>
  text === '' ? 'Required' : /^\\S+@\\S+\\.\\S+$/.test(text) ? '' : 'Not an email address';

function Header() {
  return <h1>Newsletter</h1>;
}

function Field({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return <input value={value} onChange={(event) => onChange(event.target.value)} />;
}

function Hint({ error }: { error: string }) {
  return <p>{error}</p>;
}

function Submit({ disabled }: { disabled: boolean }) {
  return <button disabled={disabled}>Subscribe</button>;
}

export function App() {
  const [email, setEmail] = useState(''); «email»
  const error = validate(email); «email»
  // Every keystroke re-renders the whole form.
  return ( «email»
    <form onSubmit={(event) => event.preventDefault()}>
      <Header />
      <Field value={email} onChange={setEmail} />
      <Hint error={error} />
      <Submit disabled={error !== ''} />
    </form>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
`),
  zustand: listing(`
import { createRoot } from 'react-dom/client';
import { create } from 'zustand';

const validate = (text: string) =>
  text === '' ? 'Required' : /^\\S+@\\S+\\.\\S+$/.test(text) ? '' : 'Not an email address';

interface FormState {
  email: string;
  setEmail: (email: string) => void;
}

const useForm = create<FormState>()((set) => ({
  email: '', «email»
  setEmail: (email) => set({ email }),
}));

function Header() {
  return <h1>Newsletter</h1>;
}

function Field() {
  const value = useForm((state) => state.email); «email»
  const setEmail = useForm((state) => state.setEmail);
  return <input value={value} onChange={(event) => setEmail(event.target.value)} />;
}

function Hint() {
  // validate runs in this selector after every store change.
  const error = useForm((state) => validate(state.email)); «error»
  return <p>{error}</p>;
}

function Submit() {
  // ...and again in this one.
  const valid = useForm((state) => validate(state.email) === ''); «valid»
  return <button disabled={!valid}>Subscribe</button>;
}

export function App() {
  return (
    <form onSubmit={(event) => event.preventDefault()}>
      <Header />
      <Field />
      <Hint />
      <Submit />
    </form>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
`),
  preact: listing(`
import { computed, signal } from '@preact/signals-react';
import { useSignals } from '@preact/signals-react/runtime';
import { createRoot } from 'react-dom/client';

const validate = (text: string) =>
  text === '' ? 'Required' : /^\\S+@\\S+\\.\\S+$/.test(text) ? '' : 'Not an email address';

const email = signal(''); «email»
const error = computed(() => validate(email.value)); «error»
// Recomputes only when the message changes, not on every keystroke.
const valid = computed(() => error.value === ''); «valid»

function Header() {
  return <h1>Newsletter</h1>;
}

function Field() {
  useSignals();
  return (
    <input
      value={email.value} «email»
      onInput={(event) => (email.value = event.currentTarget.value)}
    />
  );
}

function Hint() {
  useSignals();
  return <p>{error.value}</p>; «error»
}

function Submit() {
  useSignals();
  return <button disabled={!valid.value}>Subscribe</button>; «valid»
}

export function App() {
  return (
    <form onSubmit={(event) => event.preventDefault()}>
      <Header />
      <Field />
      <Hint />
      <Submit />
    </form>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
`),
};

const native: Record<Strategy, Line[]> = {
  joinbud: listing(`
// src/App.tsx: \`joinbud dev\` mounts the default export in a native GPUI window.
import { useSignalValue } from '@joinbud/react';
import { signal } from '@joinbud/signals';
import type { ReactNode } from 'react';
import './theme.css';

const clicks = signal(0); «clicks»
const dark = signal(true); «dark»

function Window({ children }: { children: ReactNode }) {
  const night = useSignalValue(dark); «dark»
  return <main className={night ? 'dark' : ''}>{children}</main>;
}

function TitleBar() {
  return <header>Orders</header>;
}

function Count() {
  return <p>{useSignalValue(clicks)} clicks</p>; «clicks»
}

function Buttons() {
  return (
    <div className="flex gap-2">
      <button onClick={() => clicks.update((n) => n + 1)}>Click</button>
      <button onClick={() => dark.update((on) => !on)}>Theme</button>
    </div>
  );
}

function Footer() {
  return <footer>React runs in a worker; GPUI paints each commit.</footer>;
}

export default function App() {
  return (
    <Window>
      <TitleBar />
      <Count />
      <Buttons />
      <Footer />
    </Window>
  );
}
`),
  plain: listing(`
// src/App.tsx: \`joinbud dev\` mounts the default export in a native GPUI window.
import { type ReactNode, useState } from 'react';
import './theme.css';

function Window({ dark, children }: { dark: boolean; children: ReactNode }) {
  return <main className={dark ? 'dark' : ''}>{children}</main>;
}

function TitleBar() {
  return <header>Orders</header>;
}

function Count({ value }: { value: number }) {
  return <p>{value} clicks</p>;
}

function Buttons({ onClick, onTheme }: { onClick: () => void; onTheme: () => void }) {
  return (
    <div className="flex gap-2">
      <button onClick={onClick}>Click</button>
      <button onClick={onTheme}>Theme</button>
    </div>
  );
}

function Footer() {
  return <footer>React runs in a worker; GPUI paints each commit.</footer>;
}

export default function App() {
  const [clicks, setClicks] = useState(0); «clicks»
  const [dark, setDark] = useState(true); «dark»
  // Each click sends a new snapshot of the whole window to GPUI.
  return ( «clicks»
    <Window dark={dark}>
      <TitleBar />
      <Count value={clicks} />
      <Buttons onClick={() => setClicks((n) => n + 1)} onTheme={() => setDark((on) => !on)} />
      <Footer />
    </Window>
  );
}
`),
  zustand: listing(`
// src/App.tsx: \`joinbud dev\` mounts the default export in a native GPUI window.
import type { ReactNode } from 'react';
import { create } from 'zustand';
import './theme.css';

interface AppState {
  clicks: number;
  dark: boolean;
}

const useApp = create<AppState>()(() => ({
  clicks: 0, «clicks»
  dark: true, «dark»
}));

function Window({ children }: { children: ReactNode }) {
  const night = useApp((state) => state.dark); «dark»
  return <main className={night ? 'dark' : ''}>{children}</main>;
}

function TitleBar() {
  return <header>Orders</header>;
}

function Count() {
  return <p>{useApp((state) => state.clicks)} clicks</p>; «clicks»
}

function Buttons() {
  return (
    <div className="flex gap-2">
      <button onClick={() => useApp.setState((state) => ({ clicks: state.clicks + 1 }))}>
        Click
      </button>
      <button onClick={() => useApp.setState((state) => ({ dark: !state.dark }))}>Theme</button>
    </div>
  );
}

function Footer() {
  return <footer>React runs in a worker; GPUI paints each commit.</footer>;
}

export default function App() {
  return (
    <Window>
      <TitleBar />
      <Count />
      <Buttons />
      <Footer />
    </Window>
  );
}
`),
  preact: listing(`
// src/App.tsx: \`joinbud dev\` mounts the default export in a native GPUI window.
import { signal } from '@preact/signals-react';
import { useSignals } from '@preact/signals-react/runtime';
import type { ReactNode } from 'react';
import './theme.css';

const clicks = signal(0); «clicks»
const dark = signal(true); «dark»

function Window({ children }: { children: ReactNode }) {
  useSignals();
  return <main className={dark.value ? 'dark' : ''}>{children}</main>; «dark»
}

function TitleBar() {
  return <header>Orders</header>;
}

function Count() {
  useSignals();
  return <p>{clicks.value} clicks</p>; «clicks»
}

function Buttons() {
  return (
    <div className="flex gap-2">
      <button onClick={() => clicks.value++}>Click</button>
      <button onClick={() => (dark.value = !dark.value)}>Theme</button>
    </div>
  );
}

function Footer() {
  return <footer>React runs in a worker; GPUI paints each commit.</footer>;
}

export default function App() {
  return (
    <Window>
      <TitleBar />
      <Count />
      <Buttons />
      <Footer />
    </Window>
  );
}
`),
};

const scopes: Record<Strategy, Line[]> = {
  joinbud: listing(`
import { inject, injectable, onActivate, serviceOf, token } from '@joinbud/di';
import { useInject, useSignalValue, withProviders } from '@joinbud/react';
import { computed, type ReadonlySignal, signal } from '@joinbud/signals';
import { type ReactNode, useState } from 'react';
import { createRoot } from 'react-dom/client';

const words = (text: string) => text.split(/\\s+/).filter(Boolean).length;
const WorkspaceName = token<string>('WorkspaceName');

// Neither service is provided at the app root: each lives in the scope that provides it.
@injectable()
function createWorkspace() {
  const name = inject(WorkspaceName);
  const drafts = signal<ReadonlySignal<number>[]>([]);
  const total = computed(() => drafts().reduce((sum, draft) => sum + draft(), 0)); «text»
  const add = (count: ReadonlySignal<number>) => {
    drafts.update((list) => [...list, count]);
    return () => drafts.update((list) => list.filter((entry) => entry !== count));
  };
  return { name, total, add };
}
const Workspace = serviceOf(createWorkspace);

@injectable()
function createDraft() {
  // The nearest Workspace above this editor: its own, never the other one.
  const workspace = inject(Workspace);
  const text = signal(''); «text»
  const count = computed(() => words(text())); «text»
  // Joins its workspace when the editor mounts; the returned removal runs when it unmounts.
  onActivate(() => workspace.add(count)); «open»
  return { text, count };
}
const Draft = serviceOf(createDraft);

function Total() {
  const { name, total } = useInject(Workspace);
  return <p>Workspace {name}: {useSignalValue(total)} words</p>; «text»
}

function Text() {
  const { text } = useInject(Draft);
  const value = useSignalValue(text); «text»
  return <input value={value} onChange={(event) => text.set(event.target.value)} />;
}

function WordCount() {
  return <p>{useSignalValue(useInject(Draft).count)} words</p>; «text»
}

// A child injector per editor, so each editor gets its own Draft.
const Editor = withProviders([Draft], function Editor() {
  return (
    <>
      <Text />
      <WordCount />
    </>
  );
});

// One component per workspace, each with its own name and Workspace.
const workspaceScope = (name: string) =>
  withProviders(
    [{ provide: WorkspaceName, useValue: name }, Workspace],
    function WorkspaceScope({ children }: { children: ReactNode }) {
      return (
        <>
          <Total />
          {children}
        </>
      );
    },
  );
const WorkspaceOne = workspaceScope('1');
const WorkspaceTwo = workspaceScope('2');

export function App() {
  const [open, setOpen] = useState(true); «open»
  return (
    <>
      <button onClick={() => setOpen(!open)}>{open ? 'Close' : 'Open'} editor 2·B</button>
      <WorkspaceOne>
        <Editor />
        <Editor />
      </WorkspaceOne>
      <WorkspaceTwo>
        <Editor />
        {open && <Editor />} «open»
      </WorkspaceTwo>
    </>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
`),
  plain: listing(`
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useState,
} from 'react';
import { createRoot } from 'react-dom/client';

const words = (text: string) => text.split(/\\s+/).filter(Boolean).length;

interface WorkspaceValue {
  name: string;
  total: number;
  report: (id: string, count: number | null) => void;
}
const WorkspaceContext = createContext<WorkspaceValue | null>(null);
const DraftContext = createContext({ text: '', setText: (_: string) => {}, count: 0 });

function WorkspaceScope({ name, children }: { name: string; children: ReactNode }) {
  const [counts, setCounts] = useState<Record<string, number>>({}); «text»
  const report = useCallback((id: string, count: number | null) => {
    setCounts((current) => {
      const next = { ...current };
      if (count === null) delete next[id];
      else next[id] = count;
      return next;
    });
  }, []);
  const total = Object.values(counts).reduce((sum, count) => sum + count, 0); «text»
  // Each report re-renders every consumer in this workspace.
  return (
    <WorkspaceContext.Provider value={{ name, total, report }}>
      <Total />
      {children}
    </WorkspaceContext.Provider>
  );
}

function Total() {
  const workspace = useContext(WorkspaceContext)!;
  return <p>Workspace {workspace.name}: {workspace.total} words</p>; «text»
}

function Editor() {
  const id = useId();
  const { report } = useContext(WorkspaceContext)!;
  const [text, setText] = useState(''); «text»
  const count = words(text); «text»
  // Your wiring: report the count up, and take it back when the editor unmounts.
  useEffect(() => report(id, count), [report, id, count]); «text»
  useEffect(() => () => report(id, null), [report, id]); «open»
  return (
    <DraftContext.Provider value={{ text, setText, count }}>
      <Text />
      <WordCount />
    </DraftContext.Provider>
  );
}

function Text() {
  const { text, setText } = useContext(DraftContext);
  return <input value={text} onChange={(event) => setText(event.target.value)} />;
}

function WordCount() {
  return <p>{useContext(DraftContext).count} words</p>; «text»
}

export function App() {
  const [open, setOpen] = useState(true); «open»
  return (
    <>
      <button onClick={() => setOpen(!open)}>{open ? 'Close' : 'Open'} editor 2·B</button>
      <WorkspaceScope name="1">
        <Editor />
        <Editor />
      </WorkspaceScope>
      <WorkspaceScope name="2">
        <Editor />
        {open && <Editor />} «open»
      </WorkspaceScope>
    </>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
`),
  zustand: listing(`
import { createContext, type ReactNode, useContext, useEffect, useId, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createStore, type StoreApi, useStore } from 'zustand';

const words = (text: string) => text.split(/\\s+/).filter(Boolean).length;

interface WorkspaceState {
  name: string;
  counts: Record<string, number>;
}
interface DraftState {
  text: string;
}
const WorkspaceStore = createContext<StoreApi<WorkspaceState> | null>(null);
const DraftStore = createContext<StoreApi<DraftState> | null>(null);

function WorkspaceScope({ name, children }: { name: string; children: ReactNode }) {
  // One store per workspace: create it yourself and pass it down with context.
  const [store] = useState(() => createStore<WorkspaceState>(() => ({ name, counts: {} })));
  return (
    <WorkspaceStore.Provider value={store}>
      <Total />
      {children}
    </WorkspaceStore.Provider>
  );
}

function Total() {
  const store = useContext(WorkspaceStore)!;
  const name = useStore(store, (state) => state.name);
  // Runs again after every change to this workspace's store.
  const total = useStore(store, (state) => «text»
    Object.values(state.counts).reduce((sum, count) => sum + count, 0), «text»
  );
  return <p>Workspace {name}: {total} words</p>;
}

function Editor() {
  const id = useId();
  const workspace = useContext(WorkspaceStore)!;
  const [draft] = useState(() => createStore<DraftState>(() => ({ text: '' }))); «text»
  useEffect(() => {
    // Your wiring: mirror the word count up, and remove it when the editor unmounts.
    const setCount = (count: number | null) =>
      workspace.setState((state) => {
        const counts = { ...state.counts };
        if (count === null) delete counts[id];
        else counts[id] = count;
        return { counts };
      });
    setCount(words(draft.getState().text));
    const stop = draft.subscribe((state) => setCount(words(state.text))); «text»
    return () => { «open»
      stop();
      setCount(null); «open»
    };
  }, [id, draft, workspace]);
  return (
    <DraftStore.Provider value={draft}>
      <Text />
      <WordCount />
    </DraftStore.Provider>
  );
}

function Text() {
  const draft = useContext(DraftStore)!;
  const text = useStore(draft, (state) => state.text); «text»
  return <input value={text} onChange={(event) => draft.setState({ text: event.target.value })} />;
}

function WordCount() {
  const count = useStore(useContext(DraftStore)!, (state) => words(state.text)); «text»
  return <p>{count} words</p>;
}

export function App() {
  const [open, setOpen] = useState(true); «open»
  return (
    <>
      <button onClick={() => setOpen(!open)}>{open ? 'Close' : 'Open'} editor 2·B</button>
      <WorkspaceScope name="1">
        <Editor />
        <Editor />
      </WorkspaceScope>
      <WorkspaceScope name="2">
        <Editor />
        {open && <Editor />} «open»
      </WorkspaceScope>
    </>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
`),
  preact: listing(`
import { computed, type ReadonlySignal, type Signal, signal } from '@preact/signals-react';
import { useSignals } from '@preact/signals-react/runtime';
import { createContext, type ReactNode, useContext, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';

const words = (text: string) => text.split(/\\s+/).filter(Boolean).length;

interface Workspace {
  name: string;
  drafts: Signal<ReadonlySignal<number>[]>;
  total: ReadonlySignal<number>;
}
interface Draft {
  text: Signal<string>;
  count: ReadonlySignal<number>;
}
const WorkspaceContext = createContext<Workspace | null>(null);
const DraftContext = createContext<Draft | null>(null);

function WorkspaceScope({ name, children }: { name: string; children: ReactNode }) {
  // Signals per workspace: create them yourself and pass them down with context.
  const [workspace] = useState<Workspace>(() => {
    const drafts = signal<ReadonlySignal<number>[]>([]);
    const total = computed(() => drafts.value.reduce((sum, draft) => sum + draft.value, 0)); «text»
    return { name, drafts, total };
  });
  return (
    <WorkspaceContext.Provider value={workspace}>
      <Total />
      {children}
    </WorkspaceContext.Provider>
  );
}

function Total() {
  useSignals();
  const workspace = useContext(WorkspaceContext)!;
  return <p>Workspace {workspace.name}: {workspace.total.value} words</p>; «text»
}

function Editor() {
  const workspace = useContext(WorkspaceContext)!;
  const [draft] = useState<Draft>(() => {
    const text = signal(''); «text»
    return { text, count: computed(() => words(text.value)) }; «text»
  });
  useEffect(() => {
    // Your wiring: add the draft to its workspace, and remove it when the editor unmounts.
    workspace.drafts.value = [...workspace.drafts.value, draft.count]; «open»
    return () => {
      workspace.drafts.value = workspace.drafts.value.filter((entry) => entry !== draft.count); «open»
    };
  }, [workspace, draft]);
  return (
    <DraftContext.Provider value={draft}>
      <Text />
      <WordCount />
    </DraftContext.Provider>
  );
}

function Text() {
  useSignals();
  const { text } = useContext(DraftContext)!;
  return <input value={text.value} onInput={(event) => (text.value = event.currentTarget.value)} />; «text»
}

function WordCount() {
  useSignals();
  return <p>{useContext(DraftContext)!.count.value} words</p>; «text»
}

export function App() {
  const [open, setOpen] = useState(true); «open»
  return (
    <>
      <button onClick={() => setOpen(!open)}>{open ? 'Close' : 'Open'} editor 2·B</button>
      <WorkspaceScope name="1">
        <Editor />
        <Editor />
      </WorkspaceScope>
      <WorkspaceScope name="2">
        <Editor />
        {open && <Editor />} «open»
      </WorkspaceScope>
    </>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
`),
};

/** Every scenario's listings, by scenario id. */
export const listings = { counter, cart, form, native, scopes };
