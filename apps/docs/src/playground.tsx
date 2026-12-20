import { useSignalValue } from '@joinbud/react';
import { computed, type ReadonlySignal, signal } from '@joinbud/signals';
import * as preact from '@preact/signals-core';
import {
  type CSSProperties,
  type KeyboardEvent,
  memo,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from 'react';
import { Link } from 'react-router';
import { createStore, useStore } from 'zustand';
import {
  Box,
  bump,
  newBoard,
  type Strategy,
  StrategyContext,
  strategies,
  useBoard,
  usePreact,
} from './counting';
import { type Line, listings } from './listings';
import { ScopeControls, scopeSignals, scopeTrees } from './scopes';

/*
 * Homepage playground: code on the left; on the right the same app built four ways, with plain
 * React, Zustand, Preact Signals and Joinbud. All four run the real libraries, so one click drives
 * every tree. Each component is drawn as a box that counts and flashes its own re-renders, and a
 * scoreboard counts re-renders and derived values recomputed per update.
 *
 * In the state scenarios the Joinbud signals are the source of truth and the Zustand store and
 * Preact signals mirror them; in the scopes scenario each library owns its own state. Demo state
 * lives at module scope: it never changes during prerendering, so the server markup and the first
 * client render agree.
 */

// ---------------------------------------------------------------------------------------------
// Shared state: Joinbud signals are the source; Zustand and Preact mirror them.

const count = signal(0);
const items = [
  { name: 'Keyboard', price: 89, qty: signal(1) },
  { name: 'Trackpad', price: 129, qty: signal(0) },
  { name: 'Cable', price: 12, qty: signal(2) },
];
const email = signal('');
const clicks = signal(0);
const dark = signal(true);

const validate = (text: string) =>
  text === '' ? 'Required' : /^\S+@\S+\.\S+$/.test(text) ? '' : 'Not an email address';
const sum = (qty: number[]) => items.reduce((acc, item, index) => acc + item.price * qty[index], 0);

interface State {
  count: number;
  qty: number[];
  email: string;
  clicks: number;
  dark: boolean;
}
const read = (): State => ({
  count: count(),
  qty: items.map((item) => item.qty()),
  email: email(),
  clicks: clicks(),
  dark: dark(),
});
/** All base state as one signal, for the plain React tree, which holds all of it in its root. */
const snapshot = computed(read);
const store = createStore<State>(() => snapshot.peek());
const mirror = {
  count: preact.signal(count.peek()),
  qty: items.map((item) => preact.signal(item.qty.peek())),
  email: preact.signal(email.peek()),
  clicks: preact.signal(clicks.peek()),
  dark: preact.signal(dark.peek()),
};
snapshot.subscribe((next) => {
  store.setState(next);
  preact.batch(() => {
    mirror.count.value = next.count;
    next.qty.forEach((qty, index) => {
      mirror.qty[index].value = qty;
    });
    mirror.email.value = next.email;
    mirror.clicks.value = next.clicks;
    mirror.dark.value = next.dark;
  });
});

/** One readable value, as each library exposes it. */
interface Source {
  joinbud: ReadonlySignal<unknown>;
  zustand: (state: State) => unknown;
  preact: preact.ReadonlySignal<unknown>;
  /** The value from base state, for plain React, which derives while rendering. */
  plain: (state: State) => unknown;
}
const base = (
  joinbud: ReadonlySignal<unknown>,
  pick: (state: State) => unknown,
  mirrored: preact.ReadonlySignal<unknown>,
): Source => ({ joinbud, zustand: pick, preact: mirrored, plain: pick });
/** A derived value: each library recomputes it its own way, and each run is counted. */
function derived<T>(
  joinbud: () => T,
  preactDerive: () => T,
  fromState: (state: State) => T,
): Source {
  return {
    joinbud: computed(() => {
      bump('joinbud', 'derive');
      return joinbud();
    }),
    preact: preact.computed(() => {
      bump('preact', 'derive');
      return preactDerive();
    }),
    zustand: (state) => {
      bump('zustand', 'derive');
      return fromState(state);
    },
    plain: (state) => {
      bump('plain', 'derive');
      return fromState(state);
    },
  };
}

const double = derived(
  () => count() * 2,
  () => mirror.count.value * 2,
  (state) => state.count * 2,
);
const total = derived(
  () => sum(items.map((item) => item.qty())),
  () => sum(mirror.qty.map((qty) => qty.value)),
  (state) => sum(state.qty),
);
const error = derived(
  () => validate(email()),
  () => validate(mirror.email.value),
  (state) => validate(state.email),
);
// `valid` follows `error`, so the signal libraries skip it while the message stays the same.
const valid = derived(
  () => (error.joinbud as ReadonlySignal<string>)() === '',
  () => error.preact.value === '',
  (state) => validate(state.email) === '',
);

const sources = {
  count: base(count, (state) => state.count, mirror.count),
  double,
  qty0: base(items[0].qty, (state) => state.qty[0], mirror.qty[0]),
  qty1: base(items[1].qty, (state) => state.qty[1], mirror.qty[1]),
  qty2: base(items[2].qty, (state) => state.qty[2], mirror.qty[2]),
  total,
  email: base(email, (state) => state.email, mirror.email),
  error,
  valid,
  clicks: base(clicks, (state) => state.clicks, mirror.clicks),
  dark: base(dark, (state) => state.dark, mirror.dark),
};
type Key = keyof typeof sources;

// ---------------------------------------------------------------------------------------------
// Component trees, described once and rendered by every library.

interface NodeSpec {
  name: string;
  read?: Key;
  view?: (value: never) => ReactNode;
  tone?: (value: never) => string;
  children?: NodeSpec[];
}

const mini =
  'border bg-fd-background px-2 py-0.5 text-xs font-medium transition hover:border-fd-primary/60 active:scale-95';
const miniPrimary =
  'bg-fd-primary px-2 py-0.5 text-xs font-medium text-fd-primary-foreground transition hover:opacity-90 active:scale-95';
const big = 'font-mono text-xl font-semibold tabular-nums';
const header = (title: string): NodeSpec => ({
  name: 'Header',
  view: () => <p className="text-xs font-medium">{title}</p>,
});

const row = (index: 0 | 1 | 2): NodeSpec => ({
  name: 'Row',
  read: `qty${index}`,
  view: (qty: number) => (
    <div className="flex items-center gap-1.5 text-xs">
      <span className="flex-1 truncate">{items[index].name}</span>
      <button
        type="button"
        aria-label={`Remove one ${items[index].name}`}
        className="size-5 border"
        onClick={() => items[index].qty.update((n) => Math.max(0, n - 1))}
      >
        −
      </button>
      <span className="w-3 text-center tabular-nums">{qty}</span>
      <button
        type="button"
        aria-label={`Add one ${items[index].name}`}
        className="size-5 border"
        onClick={() => items[index].qty.update((n) => n + 1)}
      >
        +
      </button>
    </div>
  ),
});

const trees: Record<string, NodeSpec> = {
  counter: {
    name: 'App',
    children: [
      header('Counter'),
      { name: 'Display', read: 'count', view: (value: number) => <p className={big}>{value}</p> },
      {
        name: 'Double',
        read: 'double',
        view: (value: number) => <p className="text-xs">double {value}</p>,
      },
      {
        name: 'Controls',
        view: () => (
          <div className="flex gap-1.5">
            <button type="button" className={mini} onClick={() => count.update((n) => n - 1)}>
              − 1
            </button>
            <button
              type="button"
              className={miniPrimary}
              onClick={() => count.update((n) => n + 1)}
            >
              + 1
            </button>
          </div>
        ),
      },
    ],
  },
  cart: {
    name: 'App',
    children: [
      header('Cart'),
      { name: 'List', children: [row(0), row(1), row(2)] },
      {
        name: 'Total',
        read: 'total',
        view: (value: number) => <p className="font-mono text-sm font-semibold">${value}</p>,
      },
    ],
  },
  form: {
    name: 'App',
    children: [
      header('Sign up'),
      {
        name: 'Field',
        read: 'email',
        view: (value: string) => (
          <input
            aria-label="Email"
            autoComplete="off"
            placeholder="you@example.com"
            className="w-full border bg-fd-background px-2 py-1 text-xs outline-none focus:border-fd-primary"
            value={value}
            onChange={(event) => email.set(event.target.value)}
          />
        ),
      },
      {
        name: 'Hint',
        read: 'error',
        view: (message: string) => (
          <p className={`text-[11px] ${message ? 'text-red-500' : 'text-fd-primary'}`}>
            {message || 'Looks good'}
          </p>
        ),
      },
      {
        name: 'Submit',
        read: 'valid',
        view: (ok: boolean) => (
          <button type="button" disabled={!ok} className={`${miniPrimary} disabled:opacity-40`}>
            Subscribe
          </button>
        ),
      },
    ],
  },
  native: {
    name: 'App',
    children: [
      {
        name: 'Window',
        read: 'dark',
        tone: (night: boolean) =>
          night ? 'bg-neutral-900 text-neutral-100' : 'bg-white text-neutral-900',
        children: [
          {
            name: 'TitleBar',
            view: () => (
              <div className="flex items-center gap-1">
                <span className="size-2 rounded-full bg-red-400" />
                <span className="size-2 rounded-full bg-amber-400" />
                <span className="size-2 rounded-full bg-emerald-400" />
                <span className="ms-auto text-[10px] opacity-70">GPUI</span>
              </div>
            ),
          },
          {
            name: 'Count',
            read: 'clicks',
            view: (value: number) => <p className={big}>{value}</p>,
          },
          {
            name: 'Buttons',
            view: () => (
              <div className="flex gap-1.5">
                <button
                  type="button"
                  className="bg-emerald-500 px-2 py-0.5 text-xs font-medium text-white active:scale-95"
                  onClick={() => clicks.update((n) => n + 1)}
                >
                  Click
                </button>
                <button
                  type="button"
                  className="border border-current/30 px-2 py-0.5 text-xs"
                  onClick={() => dark.update((on) => !on)}
                >
                  Theme
                </button>
              </div>
            ),
          },
          {
            name: 'Footer',
            view: () => <p className="text-[10px] opacity-60">Node worker → GPUI</p>,
          },
        ],
      },
    ],
  },
};

function NodeBox({
  node,
  value,
  children,
}: {
  node: NodeSpec;
  value?: unknown;
  children?: ReactNode;
}) {
  return (
    <Box name={node.name} className={node.tone?.(value as never) ?? ''}>
      {node.view?.(value as never)}
      {children}
    </Box>
  );
}

// The three signal-style readers: each subscribes its component to one value, as the library's
// React binding does.
function JoinbudReader({ node, children }: { node: NodeSpec; children?: ReactNode }) {
  const value = useSignalValue(sources[node.read as Key].joinbud);
  return (
    <NodeBox node={node} value={value}>
      {children}
    </NodeBox>
  );
}
function ZustandReader({ node, children }: { node: NodeSpec; children?: ReactNode }) {
  const value = useStore(store, sources[node.read as Key].zustand);
  return (
    <NodeBox node={node} value={value}>
      {children}
    </NodeBox>
  );
}
function PreactReader({ node, children }: { node: NodeSpec; children?: ReactNode }) {
  const value = usePreact(sources[node.read as Key].preact);
  return (
    <NodeBox node={node} value={value}>
      {children}
    </NodeBox>
  );
}
const readers = { joinbud: JoinbudReader, zustand: ZustandReader, preact: PreactReader };

/** Builds the tree once. Children are created here and passed down, so a reader that re-renders
 * leaves them alone: only components that read a changed value re-render. */
function build(node: NodeSpec, strategy: Exclude<Strategy, 'plain'>, key?: string): ReactNode {
  const children = node.children?.map((child, index) => build(child, strategy, String(index)));
  const Reader = readers[strategy];
  return node.read ? (
    <Reader key={key} node={node}>
      {children}
    </Reader>
  ) : (
    <NodeBox key={key} node={node}>
      {children}
    </NodeBox>
  );
}

/** Plain React: the root owns all state, derives while rendering and passes values down. */
function buildPlain(node: NodeSpec, state: State, key?: string): ReactNode {
  return (
    <NodeBox key={key} node={node} value={node.read ? sources[node.read].plain(state) : undefined}>
      {node.children?.map((child, index) => buildPlain(child, state, String(index)))}
    </NodeBox>
  );
}
function PlainTree({ tree }: { tree: NodeSpec }) {
  // ponytail: stands in for useState in the root. Same render behaviour, and shared state keeps
  // all four trees in step.
  const state = useSignalValue(snapshot);
  return buildPlain(tree, state);
}

const Tree = memo(function Tree({
  scenario,
  strategy,
}: {
  scenario: Scenario;
  strategy: Strategy;
}) {
  const tree = trees[scenario.id];
  const Custom = scenario.trees?.[strategy];
  return (
    <StrategyContext.Provider value={strategy}>
      {Custom ? (
        <Custom />
      ) : strategy === 'plain' ? (
        <PlainTree tree={tree} />
      ) : (
        build(tree, strategy)
      )}
    </StrategyContext.Provider>
  );
});

// ---------------------------------------------------------------------------------------------
// Code listings

interface Scenario {
  id: string;
  label: string;
  /** Values the flash and the lifecycle strip listen to, by the name the code lines use. */
  signals: Array<[name: string, source: ReadonlySignal<unknown>]>;
  code: Record<Strategy, Line[]>;
  /** Hand-written trees, for scenarios the shared tree description cannot express. */
  trees?: Record<Strategy, () => ReactNode>;
  /** Controls shown above the trees. */
  controls?: () => ReactNode;
  /** What this scenario shows, under the trees. */
  note?: string;
}

const scenarios: Scenario[] = [
  {
    id: 'counter',
    label: 'Counter',
    signals: [
      ['count', count],
      ['double', double.joinbud],
    ],
    code: listings.counter,
  },
  {
    id: 'cart',
    label: 'Cart',
    signals: [
      ...items.map((item): [string, ReadonlySignal<unknown>] => ['qty', item.qty]),
      ['total', total.joinbud],
    ],
    code: listings.cart,
  },
  {
    id: 'form',
    label: 'Form',
    signals: [
      ['email', email],
      ['error', error.joinbud],
      ['valid', valid.joinbud],
    ],
    code: listings.form,
  },
  {
    id: 'native',
    label: 'Native window',
    signals: [
      ['clicks', clicks],
      ['dark', dark],
    ],
    code: listings.native,
  },
  {
    id: 'scopes',
    label: 'DI scopes',
    signals: scopeSignals,
    code: listings.scopes,
    trees: scopeTrees,
    controls: ScopeControls,
    note: "Two workspaces, two editors each, nothing provided at the app root. Each editor's Draft finds its own workspace by walking up the injector tree, so typing in workspace 1 never touches workspace 2. Close editor 2·B: its Draft leaves its workspace and is disposed by itself; the others need effects you write to do the same.",
  },
];

// ---------------------------------------------------------------------------------------------
// Code listing: a small TSX tokenizer with GitHub-style colours, and line numbers.

const tokenPattern = new RegExp(
  [
    String.raw`(?<comment>\/\/.*$)`,
    String.raw`(?<string>'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|\`[^\`]*\`)`,
    String.raw`(?<tag><\/?[A-Za-z][\w.]*)`,
    String.raw`(?<keyword>\b(?:import|from|const|let|export|default|function|return|true|false|null|undefined|new|if|else|typeof|interface|type|as)\b)`,
    String.raw`(?<number>\b\d+(?:\.\d+)?\b)`,
    String.raw`(?<call>\b[A-Za-z_$][\w$]*(?=\s*\())`,
    String.raw`(?<type>\b[A-Z][\w$]*\b)`,
    String.raw`(?<property>(?<=\.)[A-Za-z_$][\w$]*)`,
    String.raw`(?<attribute>\b[a-z][\w]*(?==[{'"]))`,
    String.raw`(?<punctuation>=>|\/>|[{}()[\];,.<>=+*?:!|&-])`,
  ].join('|'),
  'g',
);
const tones: Record<string, string> = {
  comment: 'jb-tok-comment',
  string: 'jb-tok-string',
  tag: 'jb-tok-tag',
  keyword: 'jb-tok-keyword',
  number: 'jb-tok-number',
  call: 'jb-tok-call',
  type: 'jb-tok-type',
  property: 'jb-tok-property',
  attribute: 'jb-tok-property',
  punctuation: 'jb-tok-punctuation',
};

/** Splits one line into coloured tokens. */
function highlight(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(tokenPattern)) {
    const kind = Object.entries(match.groups ?? {}).find(([, value]) => value !== undefined)?.[0];
    if (match.index > last) out.push(text.slice(last, match.index));
    if (kind === 'tag') {
      // `<Name` reads as punctuation then a component or element name.
      const bracket = match[0].startsWith('</') ? '</' : '<';
      const name = match[0].slice(bracket.length);
      out.push(
        <span key={`${match.index}b`} className="jb-tok-punctuation">
          {bracket}
        </span>,
        <span
          key={`${match.index}n`}
          className={/^[A-Z]/.test(name) ? 'jb-tok-type' : 'jb-tok-tag'}
        >
          {name}
        </span>,
      );
    } else
      out.push(
        <span key={match.index} className={kind ? tones[kind] : undefined}>
          {match[0]}
        </span>,
      );
    last = match.index + match[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

// ---------------------------------------------------------------------------------------------
// Lifecycle strip

const steps = [
  ['Click', 'A DOM or GPUI event fires'],
  ['Event', 'The handler runs with its element id'],
  ['Signal', 'One signal publishes; dependents go stale'],
  ['Commit', 'Only stale readers re-render and commit'],
  ['Paint', 'The browser or GPUI paints the change'],
] as const;

function Lifecycle({ run }: { run: number }) {
  return (
    <div className="border-t px-4 py-4 sm:px-6">
      <ol key={run} className="jb-steps" data-run={run > 0 || undefined}>
        {steps.map(([name, hint], index) => (
          <li key={name} style={{ '--jb-step': index } as CSSProperties} title={hint}>
            <span className="jb-step-dot" aria-hidden="true" />
            <span className="text-xs font-medium sm:text-sm">{name}</span>
          </li>
        ))}
      </ol>
      <p className="mt-3 text-center text-xs text-fd-muted-foreground">
        Every interaction above replays the update path. Read{' '}
        <Link to="/docs/how-it-works" className="text-fd-primary hover:underline">
          how the framework updates
        </Link>{' '}
        and{' '}
        <Link to="/docs/native/how-it-works" className="text-fd-primary hover:underline">
          how native commits reach GPUI
        </Link>
        .
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Comparison

type Rival = Exclude<Strategy, 'joinbud'>;

/** Memoized so the playground's own flash and replay state never re-renders the measured trees. */
const Compare = memo(function Compare({ scenario }: { scenario: Scenario }) {
  const [rival, setRival] = useState<Rival>('plain');
  const [tallies] = useState(newBoard);
  useBoard(tallies);
  const Controls = scenario.controls;
  return (
    <div>
      <fieldset className="mb-3 flex flex-wrap items-center justify-center gap-1 text-xs">
        <legend className="sr-only">Compare Joinbud with</legend>
        <span className="me-1 text-fd-muted-foreground">Joinbud next to</span>
        {strategies
          .filter((entry) => entry.id !== 'joinbud')
          .map((entry) => (
            <button
              key={entry.id}
              type="button"
              aria-pressed={rival === entry.id}
              onClick={() => setRival(entry.id as Rival)}
              className={`border px-2.5 py-1 font-medium transition ${
                rival === entry.id
                  ? 'text-fd-foreground'
                  : 'border-transparent text-fd-muted-foreground hover:text-fd-foreground'
              }`}
              style={rival === entry.id ? { borderColor: entry.tone } : undefined}
            >
              {entry.label}
            </button>
          ))}
      </fieldset>
      {Controls && <Controls />}
      <div className="grid gap-3 @lg:grid-cols-2">
        {strategies.map((entry) => (
          <section
            key={entry.id}
            hidden={entry.id !== 'joinbud' && entry.id !== rival}
            aria-label={entry.label}
            className="jb-side min-w-0 border bg-fd-card/80 p-2.5"
            style={{ borderTopColor: entry.tone, borderTopWidth: 2 }}
          >
            <header className="mb-2 flex items-baseline justify-between gap-2 px-0.5">
              <span className="text-xs font-semibold" style={{ color: entry.tone }}>
                {entry.label}
              </span>
              <span className="truncate text-[10px] text-fd-muted-foreground">{entry.note}</span>
            </header>
            <Tree scenario={scenario} strategy={entry.id} />
            <ol
              ref={(element) => {
                tallies[entry.id].out.log = element;
              }}
              className="jb-log mt-2 space-y-0.5 border-t pt-2 font-mono text-[10px] text-fd-muted-foreground"
              aria-label={`${entry.label} lifecycle`}
            />
          </section>
        ))}
      </div>
      {scenario.note && (
        <p className="mt-3 border-s-2 border-fd-primary ps-3 text-xs text-fd-muted-foreground">
          {scenario.note}
        </p>
      )}
      <div className="mt-3 border bg-fd-card/80 p-3">
        <div className="mb-1.5 grid grid-cols-[6.5rem_1fr_3.5rem_3.5rem] gap-2 text-[10px] tracking-wide text-fd-muted-foreground uppercase">
          <span>Last update</span>
          <span />
          <span className="text-end">Renders</span>
          <span className="text-end">Derived</span>
        </div>
        {strategies.map((entry) => (
          <div
            key={entry.id}
            className="grid grid-cols-[6.5rem_1fr_3.5rem_3.5rem] items-center gap-2 py-0.5 text-xs"
          >
            <span className={entry.id === 'joinbud' ? 'font-semibold' : ''}>{entry.label}</span>
            <span className="h-2 overflow-hidden bg-fd-secondary">
              <span
                ref={(element) => {
                  tallies[entry.id].out.bar = element;
                }}
                className="jb-bar block h-full w-0"
                style={{ background: entry.tone }}
              />
            </span>
            <span
              ref={(element) => {
                tallies[entry.id].out.renders = element;
              }}
              className="text-end font-mono font-semibold tabular-nums"
            >
              0
            </span>
            <span
              ref={(element) => {
                tallies[entry.id].out.derived = element;
              }}
              className="text-end font-mono text-fd-muted-foreground tabular-nums"
            >
              0
            </span>
          </div>
        ))}
        <p className="mt-2 text-[10px] leading-snug text-fd-muted-foreground">
          Renders: components React re-rendered. Derived: computed values or selectors run. All four
          trees use the real libraries; the Preact tree subscribes each component to
          @preact/signals-core, as useSignals() does.
        </p>
      </div>
    </div>
  );
});

// ---------------------------------------------------------------------------------------------
// Playground

const clamp = (amount: number) => Math.min(70, Math.max(25, amount));

export function Playground() {
  const [activeId, setActiveId] = useState(scenarios[0].id);
  const active = scenarios.find((scenario) => scenario.id === activeId) ?? scenarios[0];
  const [listing, setListing] = useState<Strategy>('joinbud');
  const [split, setSplit] = useState(40);
  const [flash, setFlash] = useState<Record<string, number>>({});
  const [run, setRun] = useState(0);
  const grid = useRef<HTMLDivElement>(null);

  // Subscribe after mount: the flash and replay are client-only.
  useEffect(() => {
    const stops = active.signals.map(([name, source]) =>
      source.subscribe(() => {
        setFlash((counts) => ({ ...counts, [name]: (counts[name] ?? 0) + 1 }));
        setRun((n) => n + 1);
      }),
    );
    return () => {
      for (const stop of stops) stop();
    };
  }, [active]);

  const drag = (event: PointerEvent<HTMLDivElement>) => {
    const box = grid.current?.getBoundingClientRect();
    if (!box || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    setSplit(clamp(((event.clientX - box.left) / box.width) * 100));
  };
  const nudge = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = { ArrowLeft: split - 5, ArrowRight: split + 5, Home: 25, End: 70 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setSplit(clamp(next));
  };

  const code = active.code[listing];
  return (
    <div className="border bg-fd-card shadow-2xl shadow-fd-primary/10">
      <div role="tablist" aria-label="Demo" className="flex overflow-x-auto border-b">
        {scenarios.map((scenario) => (
          <button
            key={scenario.id}
            type="button"
            role="tab"
            id={`jb-tab-${scenario.id}`}
            aria-selected={scenario.id === activeId}
            aria-controls="jb-demo-panel"
            onClick={() => {
              setActiveId(scenario.id);
              setFlash({});
            }}
            className={`shrink-0 border-e px-4 py-2.5 text-sm font-medium transition ${
              scenario.id === activeId
                ? 'bg-fd-secondary text-fd-foreground shadow-[inset_0_-2px_var(--color-fd-primary)]'
                : 'text-fd-muted-foreground hover:text-fd-foreground'
            }`}
          >
            {scenario.label}
          </button>
        ))}
      </div>
      <div
        ref={grid}
        id="jb-demo-panel"
        role="tabpanel"
        aria-labelledby={`jb-tab-${active.id}`}
        className="jb-split"
        style={{ '--jb-split': `${split}%` } as CSSProperties}
      >
        <div className="jb-code flex min-w-0 flex-col overflow-hidden">
          <fieldset className="flex overflow-x-auto border-b text-xs">
            <legend className="sr-only">Code listing</legend>
            {strategies.map((entry) => (
              <button
                key={entry.id}
                type="button"
                aria-pressed={listing === entry.id}
                onClick={() => setListing(entry.id)}
                className={`shrink-0 border-e px-3 py-2 font-mono transition ${
                  listing === entry.id
                    ? 'bg-fd-card text-fd-foreground'
                    : 'bg-fd-secondary/50 text-fd-muted-foreground hover:text-fd-foreground'
                }`}
                style={
                  listing === entry.id ? { boxShadow: `inset 0 2px ${entry.tone}` } : undefined
                }
              >
                {entry.label}
              </button>
            ))}
          </fieldset>
          <pre className="jb-listing min-h-0 flex-1 overflow-auto py-3 font-mono text-[12px] leading-6">
            <code className="grid">
              {code.map(([text, watches], row) => (
                <div
                  // A changed count remounts the line, which restarts its flash animation.
                  // biome-ignore lint/suspicious/noArrayIndexKey: Lines of a static listing never reorder.
                  key={`${active.id}-${listing}-${row}-${watches ? (flash[watches] ?? 0) : 0}`}
                  className={`jb-line ${watches && flash[watches] ? 'jb-flash' : ''}`}
                >
                  <span className="jb-gutter" aria-hidden="true">
                    {row + 1}
                  </span>
                  <span className="min-w-0 flex-1 pe-4 [overflow-wrap:anywhere]">
                    {text ? highlight(text) : ' '}
                  </span>
                </div>
              ))}
            </code>
          </pre>
        </div>
        {/* biome-ignore lint/a11y/useSemanticElements: A focusable, draggable splitter is the ARIA window-splitter pattern; <hr> cannot take focus or a value. */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize code and preview"
          aria-valuemin={25}
          aria-valuemax={70}
          aria-valuenow={Math.round(split)}
          tabIndex={0}
          className="jb-divider"
          onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
          onPointerMove={drag}
          onKeyDown={nudge}
        />
        <div className="jb-preview @container p-3">
          <Compare key={active.id} scenario={active} />
        </div>
      </div>
      <Lifecycle run={run} />
    </div>
  );
}
