import type * as preact from '@preact/signals-core';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useSyncExternalStore,
} from 'react';

/*
 * Render accounting shared by the playground's scenarios: which library a tree uses, how many
 * components it re-rendered and how many derived values it recomputed in the last update, and a
 * short lifecycle log. Counting starts only once a comparison has mounted.
 */

export type Strategy = 'plain' | 'zustand' | 'preact' | 'joinbud';

export const strategies: Array<{ id: Strategy; label: string; tone: string; note: string }> = [
  { id: 'plain', label: 'Plain React', tone: '#f97316', note: 'useState in the parent' },
  { id: 'zustand', label: 'Zustand', tone: '#eab308', note: 'a selector per component' },
  { id: 'preact', label: 'Preact Signals', tone: '#a855f7', note: 'signals read with .value' },
  {
    id: 'joinbud',
    label: 'Joinbud',
    tone: 'var(--color-fd-primary)',
    note: 'signals read in place',
  },
];

interface Tally {
  renders: number;
  derived: number;
  stamp: number;
  out: {
    renders?: HTMLElement | null;
    derived?: HTMLElement | null;
    bar?: HTMLElement | null;
    log?: HTMLElement | null;
  };
}
export type Board = Record<Strategy, Tally>;
export const newBoard = (): Board => {
  const tally = (): Tally => ({ renders: 0, derived: 0, stamp: 0, out: {} });
  return { plain: tally(), zustand: tally(), preact: tally(), joinbud: tally() };
};

/** The board of the mounted comparison. Null while trees mount, so mounting is not counted. */
let board: Board | null = null;
export function useBoard(tallies: Board) {
  // Effects of children run before this one, so every tree has mounted when counting starts.
  useEffect(() => {
    // Start after mount effects have settled: effects that report state up (plain React's
    // context wiring) re-render once on mount, and that is not an update.
    const timer = setTimeout(() => {
      board = tallies;
    }, 100);
    return () => {
      clearTimeout(timer);
      if (board === tallies) board = null;
    };
  }, [tallies]);
}

export function bump(strategy: Strategy, kind: 'render' | 'derive') {
  const tally = board?.[strategy];
  if (!tally) return;
  const now = performance.now();
  // ponytail: work closer than 80ms counts as one update; a profiler would group by commit.
  if (now - tally.stamp > 80) {
    tally.renders = 0;
    tally.derived = 0;
  }
  tally.stamp = now;
  if (kind === 'render') tally.renders += 1;
  else tally.derived += 1;
  const { out } = tally;
  if (out.renders) out.renders.textContent = String(tally.renders);
  if (out.derived) out.derived.textContent = String(tally.derived);
  if (out.bar) out.bar.style.width = `${Math.min(100, (tally.renders / 8) * 100)}%`;
}

/** Adds a line to a tree's lifecycle log, newest first, keeping the last three. */
export function log(strategy: Strategy, text: string) {
  const list = board?.[strategy].out.log;
  if (!list) return;
  const item = document.createElement('li');
  item.textContent = text;
  list.prepend(item);
  while (list.children.length > 3) list.lastElementChild?.remove();
}

export const StrategyContext = createContext<Strategy>('joinbud');

/** One component's region: a labelled box that counts and flashes each re-render after mount. */
export function Box({
  name,
  className = '',
  children,
}: {
  name: string;
  className?: string;
  children?: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const badge = useRef<HTMLSpanElement>(null);
  const seen = useRef<{ token: object | null; renders: number }>({ token: null, renders: -1 });
  const strategy = useContext(StrategyContext);
  const token = {};
  // No dependency list: this runs after every commit of this component, which is what we count.
  useEffect(() => {
    // StrictMode re-runs effects for the same render; the token tells a re-run from a re-render.
    if (seen.current.token === token) return;
    seen.current.token = token;
    // Renders before counting starts are part of mounting.
    if (!board) {
      seen.current.renders = 0;
      return;
    }
    seen.current.renders += 1;
    bump(strategy, 'render');
    if (badge.current) {
      badge.current.textContent = `×${seen.current.renders}`;
      badge.current.dataset.hot = '';
    }
    const tone = strategies.find((entry) => entry.id === strategy)?.tone ?? 'currentColor';
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches)
      root.current?.animate(
        [
          {
            backgroundColor: `color-mix(in oklab, ${tone} 22%, transparent)`,
            outlineColor: tone,
          },
          { backgroundColor: 'transparent', outlineColor: 'transparent' },
        ],
        { duration: 900, easing: 'ease-out' },
      );
  });
  return (
    <div ref={root} className={`jb-box ${className}`}>
      <span className="jb-box-label">
        {name}
        <span ref={badge} className="jb-box-badge">
          ×0
        </span>
      </span>
      {children}
    </div>
  );
}

/** Subscribes a component to a Preact signal, as @preact/signals-react's useSignals() does. */
export function usePreact<T>(source: preact.ReadonlySignal<T>): T {
  // ponytail: @preact/signals-react is not bundled here; this is its per-component subscription.
  const subscribe = useCallback((notify: () => void) => source.subscribe(() => notify()), [source]);
  return useSyncExternalStore(
    subscribe,
    () => source.value,
    () => source.peek(),
  );
}
