import { batch, computed, createReactiveScope, effect, flushEffects, signal } from '@joinbud/delta';
import { useMemo, useState } from 'react';
import { Badge, Choice, Columns, Output, Panel, Switch } from '../kit';

type Writes = 'move' | 'return';

/** What a subscriber and an effect receive from the same writes. */
function observe(writes: Writes, batched: boolean) {
  const street = signal('1 Main Street');
  const city = signal('Leeds');
  const label = computed(() => `${street()}, ${city()}`);
  const listener: string[] = [];
  let reaction: string[] = [];
  const stop = label.subscribe((value) => listener.push(value));
  const scope = createReactiveScope();
  scope.run(() =>
    effect(() => {
      reaction.push(label());
    }),
  );
  scope.activate();
  flushEffects(scope);
  reaction = [];

  const write = () => {
    street.set('9 High Street');
    city.set('York');
    if (writes === 'return') {
      street.set('1 Main Street');
      city.set('Leeds');
    }
  };
  if (batched) batch(write);
  else write();
  flushEffects(scope);
  stop();
  scope.dispose();
  return { listener, reaction };
}

const real = ['1 Main Street, Leeds', '9 High Street, York'];
const lines = {
  move: ["street.set('9 High Street')", "city.set('York')"],
  return: [
    "street.set('9 High Street')",
    "city.set('York')",
    "street.set('1 Main Street')",
    "city.set('Leeds')",
  ],
};

function Received({ title, note, values }: { title: string; note: string; values: string[] }) {
  return (
    <Panel
      title={title}
      note={note}
      aside={<Badge tone={values.length ? 'info' : 'idle'}>Calls: {values.length}</Badge>}
    >
      {values.length > 0 && (
        <ol className="grid gap-1 text-sm">
          {values.map((value, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a fixed record of calls, never reordered.
            <li key={index} className="flex flex-wrap items-center justify-between gap-x-2">
              {value}
              {!real.includes(value) && <Badge tone="warn">Never existed</Badge>}
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}

export default function FrameworkBatching() {
  const [batched, setBatched] = useState(false);
  const [writes, setWrites] = useState<Writes>('move');
  const { listener, reaction } = useMemo(() => observe(writes, batched), [writes, batched]);
  const code = lines[writes];

  return (
    <div className="grid gap-3">
      <Choice
        label="Writes"
        options={[
          ['move', 'Move to York'],
          ['return', 'Move to York and back'],
        ]}
        value={writes}
        onChange={setWrites}
      />
      <Switch label="Use batch" checked={batched} onChange={setBatched} />
      <Output label="The code that runs">
        {batched ? `batch(() => {\n  ${code.join(';\n  ')};\n});` : `${code.join(';\n')};`}
      </Output>
      <div role="status">
        <Columns>
          <Received title="subscribe" note="Notified synchronously" values={listener} />
          <Received title="effect" note="Runs later, on a microtask" values={reaction} />
        </Columns>
      </div>
    </div>
  );
}
