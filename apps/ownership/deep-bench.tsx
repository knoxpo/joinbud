import { useSignalValue } from '@joinbud/react';
import { signal } from '@joinbud/signals';
import { memo, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { CompiledLeaf } from '../compiled-routes/perf/compiled';
import { Button, type Counters } from '../compiled-routes/perf/leaf-view';

type Variant = 'B0' | 'B1' | 'J1-E' | 'J1-C';
function store() {
  let val = 0;
  const listeners = new Set<() => void>();
  return {
    read: () => val,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    inc() {
      val++;
      for (const fn of listeners) fn();
    },
  };
}
function Local({ counts }: { counts: Counters }) {
  const [n, set] = useState(0);
  return <Button counts={counts} value={n} inc={() => set((old) => old + 1)} />;
}
function Selective({ counts }: { counts: Counters }) {
  const [s] = useState(store);
  return <Button counts={counts} value={useSyncExternalStore(s.subscribe, s.read)} inc={s.inc} />;
}
function Joined({ counts }: { counts: Counters }) {
  const [s] = useState(() => signal(0));
  return <Button counts={counts} value={useSignalValue(s)} inc={() => s.update((n) => n + 1)} />;
}
interface BranchProps {
  depth: number;
  variant: Variant;
  counts: Counters;
}
const Layer = memo(function Layer({ depth, variant, counts }: BranchProps) {
  counts.layers++;
  return (
    <div>
      {depth === 1 ? (
        variant === 'B0' ? (
          <Local counts={counts} />
        ) : variant === 'B1' ? (
          <Selective counts={counts} />
        ) : variant === 'J1-C' ? (
          <CompiledLeaf counts={counts} />
        ) : (
          <Joined counts={counts} />
        )
      ) : (
        <Layer depth={depth - 1} variant={variant} counts={counts} />
      )}
    </div>
  );
});
const branchIds = Array.from({ length: 10 }, (_, i) => `branch-${i}`);
function Tree({ variant, counts }: { variant: Variant; counts: Counters }) {
  const [rev, set] = useState(0);
  return (
    <main>
      <button type="button" id="parent" onClick={() => set((n) => n + 1)}>
        {rev}
      </button>
      {branchIds.map((id) => (
        <Layer key={id} variant={variant} counts={counts} depth={99} />
      ))}
    </main>
  );
}
export function deep(host: HTMLElement, variant: Variant) {
  const counts = { layers: 0, leaves: 0 },
    root = createRoot(host),
    begin = performance.now();
  try {
    flushSync(() => root.render(<Tree variant={variant} counts={counts} />));
    const mountMs = performance.now() - begin;
    if (counts.layers !== 990 || counts.leaves !== 10)
      throw new Error('Incorrect mounted branch/component counts');
    const leaf = host.querySelector<HTMLButtonElement>('[data-leaf]'),
      parent = host.querySelector<HTMLButtonElement>('#parent');
    if (!leaf || !parent) throw new Error('Missing controls');
    const start = performance.now();
    for (let i = 0; i < 16; i++) flushSync(() => leaf.click());
    const leafMs = performance.now() - start,
      parentStart = performance.now();
    for (let i = 0; i < 8; i++) flushSync(() => parent.click());
    const parentMs = performance.now() - parentStart;
    const dom = Array.from(host.querySelectorAll('[data-leaf]'), (el) => el.textContent).join(',');
    if (
      dom !== '16,0,0,0,0,0,0,0,0,0' ||
      parent.textContent !== '8' ||
      Number(counts.leaves) !== 26 ||
      counts.layers !== 990
    )
      throw new Error('Incorrect DOM or selective invalidation');
    return {
      mountMs,
      leafMs,
      parentMs,
      output: `${dom}|${parent.textContent}|${counts.layers}|${counts.leaves}`,
    };
  } finally {
    root.unmount();
  }
}
