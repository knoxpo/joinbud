import { linkedSignal, signal } from '@joinbud/delta';
import { useMemo, useState } from 'react';
import { Arrow, Badge, Choice, Columns, Panel, Result } from '../kit';

const offers = {
  home: ['standard', 'express', 'pickup'],
  abroad: ['standard', 'express'],
  island: ['standard'],
};
type Place = keyof typeof offers;
type Step = { place: Place } | { pick: string };

/** Repeat the reader's steps on two linked signals that share a source. */
function play(steps: readonly Step[]) {
  const options = signal(offers.home);
  const keeps = linkedSignal<string[], string>({
    source: options,
    computation: (list, previous) => list.find((id) => id === previous?.value) ?? list[0],
  });
  const resets = linkedSignal<string[], string>({
    source: options,
    computation: (list) => list[0],
  });
  let before = keeps();
  resets();
  for (const step of steps) {
    before = keeps();
    if ('place' in step) options.set(offers[step.place]);
    else {
      keeps.set(step.pick);
      resets.set(step.pick);
    }
    resets();
  }
  return { options: options(), keeps: keeps(), resets: resets(), before };
}

export default function FrameworkLinked() {
  const [steps, setSteps] = useState<readonly Step[]>([]);
  const [place, setPlace] = useState<Place>('home');
  const view = useMemo(() => play(steps), [steps]);
  const last = steps.at(-1);
  const moved = last && 'place' in last;

  return (
    <div className="grid gap-3">
      <Panel title="Source: the options on offer" tone="accent">
        <Choice
          label="Deliver to"
          options={[
            ['home', 'Home'],
            ['abroad', 'Abroad, no pickup'],
            ['island', 'Island, standard only'],
          ]}
          value={place}
          onChange={(next) => {
            setPlace(next);
            setSteps([...steps, { place: next }]);
          }}
        />
      </Panel>
      <Panel title="Manual write: set the shipping yourself">
        <Choice
          label="Shipping"
          options={view.options}
          value={view.keeps}
          onChange={(pick) => setSteps([...steps, { pick }])}
        />
      </Panel>
      <Arrow />
      <Columns>
        <Panel
          title={`First linked signal: ${view.keeps}`}
          note="Computation keeps the previous value while it is still offered"
          tone="on"
          aside={<Badge tone="on">Keeps a valid choice</Badge>}
        />
        <Panel
          title={`Second linked signal: ${view.resets}`}
          note="Computation ignores the previous value"
          tone="info"
          aside={<Badge tone="info">Always starts over</Badge>}
        />
      </Columns>
      <Result
        title={
          !last
            ? 'Both start with the first option'
            : !moved
              ? 'Both hold your choice until the source changes'
              : view.keeps === view.before
                ? `The source changed. ${view.before} is still offered`
                : `The source changed. ${view.before} is gone, so both take the first option`
        }
      />
    </div>
  );
}
