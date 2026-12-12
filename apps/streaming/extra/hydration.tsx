import { signal } from '@joinbud/signals';
import { createHydrationRegistry, type TransferSchema, type TransferSlot } from '@joinbud/ssr';
import { Suspense, use, useEffect, useSyncExternalStore } from 'react';

const revision: TransferSlot<number> = {
  id: 'revision',
  version: 1,
  encode: (n) => n,
  decode(value) {
    if (typeof value !== 'number' || !Number.isSafeInteger(value))
      throw new Error('Invalid revision');
    return value;
  },
};
const schema: TransferSchema = { root: 'bench', slots: [revision] };

export { revision, schema };

type Boundary = 'first' | 'late';
export function hydrationModel(variant: string, generation: string, payload: string) {
  const registry = variant === 'joinbud' ? createHydrationRegistry(schema) : undefined;
  const snapshot = registry?.open(generation, payload);
  const control = () => {
    const [wire, root, gen, boundaries, rows] = JSON.parse(payload);
    if (
      wire !== 1 ||
      root !== 'bench' ||
      gen !== generation ||
      boundaries.join(',') !== 'first,late' ||
      rows.length !== 1
    )
      throw new Error('Invalid reference snapshot');
    return revision.decode(rows[0][3]);
  };
  const initial = snapshot ? snapshot.read('cart', revision) : control();
  let live = initial;
  const graph = snapshot ? signal(initial) : undefined,
    listeners = new Set<() => void>(),
    pending = new Set<Boundary>(['first', 'late']);
  const reads: { name: Boundary; value: number }[] = [];
  return {
    live: () => (graph ? graph() : live),
    inc() {
      if (graph) graph.update((n) => n + 1);
      else {
        live++;
        for (const fn of listeners) fn();
      }
    },
    subscribe(fn: () => void) {
      if (graph) return graph.subscribe(fn);
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    initial(name: Boundary) {
      if (!pending.has(name)) throw new Error('Read released initial value');
      const value = snapshot ? snapshot.read('cart', revision) : initial;
      reads.push({ name, value });
      return value;
    },
    complete(name: Boundary) {
      snapshot?.complete(name);
      pending.delete(name);
      if (snapshot && snapshot.pending !== pending.size)
        throw new Error('Registry retention mismatch');
    },
    pending,
    reads,
    dispose() {
      registry?.dispose();
      pending.clear();
      listeners.clear();
    },
  };
}
export interface TimingState {
  model: ReturnType<typeof hydrationModel>;
  hold: () => Promise<void> | undefined;
  complete: (name: Boundary) => void;
  release: () => void;
}
function Row({ name, state }: { name: Boundary; state: TimingState }) {
  const gate = name === 'late' ? state.hold() : undefined;
  if (gate) use(gate);
  const n = useSyncExternalStore(state.model.subscribe, state.model.live, () =>
    state.model.initial(name),
  );
  useEffect(() => {
    state.model.complete(name);
    state.complete(name);
  }, [name, state]);
  return <span data-boundary={name}>{n}</span>;
}
export function Surface({ state }: { state: TimingState }) {
  return (
    <main>
      <Suspense fallback="Waiting">
        <Row name="first" state={state} />
      </Suspense>
      <button id="edit" type="button" onClick={state.model.inc}>
        Edit
      </button>
      <button id="release" type="button" onClick={state.release}>
        Release
      </button>
      <Suspense fallback="Waiting">
        <Row name="late" state={state} />
      </Suspense>
    </main>
  );
}
