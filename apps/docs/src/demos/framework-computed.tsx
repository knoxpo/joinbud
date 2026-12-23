import { computed, signal } from '@joinbud/delta';
import { useMemo, useState } from 'react';
import { Action, Badge, Columns, Panel, Result } from '../kit';

type Room = 'kitchen' | 'bedroom';
type Step = Room | 'switch' | 'read';

/** Repeat the reader's steps on a new computed value and report the last one. */
function play(steps: readonly Step[]) {
  let calculations = 0;
  let reads: string[] = [];
  let answer: string | undefined;
  let calculated = false;
  const room = signal<Room>('kitchen');
  const degrees = { kitchen: signal(20), bedroom: signal(17) };
  const label = computed(() => {
    calculations++;
    reads = ['room', room()];
    return `${room()}: ${degrees[room()]()} °C`;
  });
  for (const step of steps) {
    const before = calculations;
    if (step === 'read') answer = label();
    else if (step === 'switch') room.update((now) => (now === 'kitchen' ? 'bedroom' : 'kitchen'));
    else degrees[step].update((n) => n + 1);
    calculated = calculations > before;
  }
  return {
    calculations,
    reads,
    answer,
    calculated,
    room: room(),
    kitchen: degrees.kitchen(),
    bedroom: degrees.bedroom(),
  };
}

export default function FrameworkComputed() {
  const [steps, setSteps] = useState<readonly Step[]>([]);
  const view = useMemo(() => play(steps), [steps]);
  const act = (step: Step) => setSteps([...steps, step]);
  const input = (name: string, value: string, step: Step, action: string) => {
    const tracked = view.reads.includes(name);
    return (
      <Panel
        title={<code>{name}</code>}
        note={value}
        tone={tracked ? 'accent' : 'idle'}
        dim={!tracked}
        aside={
          <Badge tone={tracked ? 'accent' : 'idle'}>{tracked ? 'Tracked' : 'Not tracked'}</Badge>
        }
      >
        <Action onClick={() => act(step)}>{action}</Action>
      </Panel>
    );
  };
  const last = steps.at(-1);

  return (
    <div className="grid gap-3">
      <Columns count={3}>
        {input('room', view.room, 'switch', 'Switch room')}
        {input('kitchen', `${view.kitchen} °C`, 'kitchen', 'Add 1 °C')}
        {input('bedroom', `${view.bedroom} °C`, 'bedroom', 'Add 1 °C')}
      </Columns>
      <Panel
        title={<code>label = computed(…)</code>}
        note="Reads room, and then only the temperature of that room"
        aside={<Badge>Calculations: {view.calculations}</Badge>}
      >
        <Action onClick={() => act('read')}>Read label()</Action>
      </Panel>
      <Result
        title={
          last === 'read'
            ? `${view.calculated ? 'Calculated' : 'Returned from the cache'}: ${view.answer}`
            : 'Nothing was calculated'
        }
        tone={last !== 'read' ? 'idle' : view.calculated ? 'on' : 'info'}
      >
        {last === undefined && 'The value exists, but nobody has read it yet.'}
        {last !== undefined &&
          last !== 'read' &&
          'A write only changes the input. Read label() now.'}
        {last === 'read' &&
          (view.calculated
            ? 'It was the first read, or a tracked input had changed.'
            : 'No tracked input has changed since the last calculation.')}
      </Result>
    </div>
  );
}
