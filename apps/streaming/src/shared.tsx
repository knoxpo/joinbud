import { signal, type WritableSignal } from '@joinbud/signals';
import type { HydrationSnapshot, TransferSchema, TransferSlot } from '@joinbud/ssr';
import { Suspense, use, useCallback, useEffect, useSyncExternalStore } from 'react';
export const revision: TransferSlot<number> = {
  id: 'revision',
  version: 1,
  encode: (value) => value,
  decode(input) {
    if (typeof input !== 'number' || !Number.isSafeInteger(input))
      throw new Error('Invalid invoice revision');
    return input;
  },
};
export const schema: TransferSchema = { root: 'invoice-app', slots: [revision] };
export const scopeId = 'draft:42';
export function openLive(snapshot: HydrationSnapshot) {
  return signal(snapshot.read(scopeId, revision));
}
interface Props {
  live: WritableSignal<number>;
  snapshot: HydrationSnapshot;
  hold?: () => Promise<void> | undefined;
  release?: () => void;
  observe?: (boundary: string, initial: number) => void;
  completed?: (boundary: string, pending: number) => void;
}
function Boundary({ name, state }: { name: string; state: Props }) {
  const suspended = name === 'late' ? state.hold?.() : undefined;
  if (suspended) use(suspended);
  // Signal methods are shared: bind the subscription once per signal.
  const subscribe = useCallback((notify: () => void) => state.live.subscribe(notify), [state.live]);
  const value = useSyncExternalStore(subscribe, state.live, () => {
    const initial = state.snapshot.read(scopeId, revision);
    state.observe?.(name, initial);
    return initial;
  });
  useEffect(() => {
    state.snapshot.complete(name);
    state.completed?.(name, state.snapshot.pending);
  }, [state, name]);
  return (
    <p>
      <span id={name}>{value}</span>
    </p>
  );
}
export function Content({ state }: { state: Props }) {
  return (
    <>
      <h1>Streamed revision</h1>
      <Suspense fallback={<p>Loading first revision</p>}>
        <Boundary name="early" state={state} />
      </Suspense>
      <button type="button" onClick={() => state.live.update((value) => value + 1)}>
        Edit revision
      </button>
      <button type="button" onClick={state.release}>
        Hydrate delayed boundary
      </button>
      <Suspense fallback={<p>Loading delayed revision</p>}>
        <Boundary name="late" state={state} />
      </Suspense>
    </>
  );
}
