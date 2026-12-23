import { signal } from '@joinbud/delta';
import {
  type AtomStore,
  atom,
  atomAction,
  atomDerive,
  createAtomStore,
} from '@joinbud/delta/atoms';
import { useDeltaValue } from '@joinbud/delta-react';
import { useState } from 'react';
import { Action, Badge, Columns, Panel, Result } from '../kit';

const itemsAtom = atom(0);
const totalAtom = atomDerive((get) => get(itemsAtom) * 100);
const add = atomAction(({ get, set }) => set(itemsAtom, get(itemsAtom) + 1));

function Request({ name, store, onAdd }: { name: string; store: AtomStore; onAdd: () => void }) {
  const items = useDeltaValue(store.bind(itemsAtom));
  const total = useDeltaValue(store.bind(totalAtom));
  return (
    <Panel title={`Request ${name}`} aside={<Badge>Its own atom store</Badge>}>
      <dl className="grid grid-cols-[1fr_auto] gap-1 text-sm">
        <dt>
          <code className="text-xs">bind(itemsAtom)</code>
        </dt>
        <dd className="text-end font-semibold tabular-nums">{items}</dd>
        <dt>
          <code className="text-xs">bind(totalAtom)</code>
        </dt>
        <dd className="text-end font-semibold tabular-nums">{total}</dd>
      </dl>
      <div>
        <Action onClick={onAdd}>Add an item in {name}</Action>
      </div>
    </Panel>
  );
}

export default function DeltaAtoms() {
  const [{ a, b, shared }] = useState(() => ({
    a: createAtomStore(),
    b: createAtomStore(),
    shared: signal(0),
  }));
  const inA = useDeltaValue(a.bind(itemsAtom));
  const inB = useDeltaValue(b.bind(itemsAtom));
  const inShared = useDeltaValue(shared);
  const addTo = (store: AtomStore) => () => {
    store.run(add);
    shared.update((count) => count + 1);
  };
  const leaked = inA > 0 && inB > 0;

  return (
    <div className="grid gap-3">
      <Columns>
        <Request name="A" store={a} onAdd={addTo(a)} />
        <Request name="B" store={b} onAdd={addTo(b)} />
      </Columns>
      <Panel
        title="The same count in one signal that both requests share"
        note="What a signal at the top of a module would be"
        tone={leaked ? 'off' : 'idle'}
        aside={<strong className="tabular-nums">{inShared}</strong>}
      />
      <Result
        title={`Atom stores: A has ${inA}, B has ${inB}. Shared signal: both have ${inShared}`}
        tone={leaked ? 'off' : 'on'}
      >
        {leaked
          ? 'The shared signal mixed both requests. Each atom store kept its own count.'
          : 'Add an item in both requests to see them mix in the shared signal.'}
      </Result>
    </div>
  );
}
