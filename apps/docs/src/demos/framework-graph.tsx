import { computed, createReactiveScope, effect, flushEffects, signal } from '@joinbud/delta';
import { useMemo, useState } from 'react';
import { Action, Arrow, Badge, Columns, Panel, Result, Switch } from '../kit';

type Step = 'add' | 'remove' | 'note' | 'start' | 'stop';

/** Build the graph, repeat the reader's steps and report what the last one ran. */
function play(steps: readonly Step[]) {
  let ran: string[] = [];
  let shipping = false;
  let sum = 0;
  const quantity = signal(1);
  const note = signal(1);
  const total = computed(() => {
    ran.push('total');
    sum = quantity() * 20;
    return sum;
  });
  const freeShipping = computed(() => {
    ran.push('freeShipping');
    shipping = total() >= 50;
    return shipping;
  });
  const scope = createReactiveScope();
  scope.run(() => {
    effect(() => {
      ran.push('autosave');
      total();
    });
    effect(() => {
      ran.push('banner');
      freeShipping();
    });
  });
  scope.activate();
  flushEffects(scope);

  let shippingBefore: boolean | undefined;
  for (const step of steps) {
    ran = [];
    shippingBefore = shipping;
    if (step === 'add') quantity.update((n) => n + 1);
    if (step === 'remove') quantity.update((n) => n - 1);
    if (step === 'note') note.update((n) => n + 1);
    if (step === 'start') scope.activate();
    if (step === 'stop') scope.deactivate();
    flushEffects(scope);
  }
  const view = { ran, shipping, sum, quantity: quantity(), note: note() };
  scope.dispose();
  return { ...view, same: shipping === shippingBefore };
}

export default function FrameworkGraph() {
  const [steps, setSteps] = useState<readonly Step[]>([]);
  const view = useMemo(() => play(steps), [steps]);
  const act = (step: Step) => setSteps([...steps, step]);
  const active = steps.findLast((step) => step === 'start' || step === 'stop') !== 'stop';
  const node = (name: string, formula: string, done: string) => {
    const ran = view.ran.includes(name);
    return (
      <Panel
        title={<code>{name}</code>}
        note={formula}
        tone={ran ? 'on' : 'idle'}
        aside={<Badge tone={ran ? 'on' : 'idle'}>{ran ? done : 'Did not run'}</Badge>}
      />
    );
  };

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap gap-2">
        <Action onClick={() => act('add')}>Add one</Action>
        <Action disabled={view.quantity === 0} onClick={() => act('remove')}>
          Remove one
        </Action>
        <Action onClick={() => act('note')}>Change the note</Action>
      </div>
      <Switch
        label="Effects are active"
        note="Without them, nobody reads the computed values"
        checked={active}
        onChange={(on) => act(on ? 'start' : 'stop')}
      />
      <div>
        <Columns>
          <Panel title={<code>quantity</code>} note={`Signal: ${view.quantity}`} />
          <Panel title={<code>note</code>} note={`Signal: version ${view.note}, read by nobody`} />
        </Columns>
        <Arrow />
        <Columns>
          {node('total', `quantity × 20, last result ${view.sum}`, 'Recalculated')}
          {node(
            'freeShipping',
            `total ≥ 50, last result ${view.shipping}`,
            view.same ? 'Same result' : 'Recalculated',
          )}
        </Columns>
        <Arrow />
        <Columns>
          {node('autosave', 'Effect that reads total', 'Ran')}
          {node('banner', 'Effect that reads freeShipping', 'Ran')}
        </Columns>
      </div>
      <Result title={view.ran.length ? `Ran: ${view.ran.join(', ')}` : 'Nothing ran'}>
        {steps.length === 0 && 'The first run records what each one reads.'}
        {view.ran.includes('freeShipping') &&
          !view.ran.includes('banner') &&
          'freeShipping has the same result as before, so the banner effect did not run.'}
        {steps.at(-1) === 'note' && 'Nothing reads the note, so its change reaches nobody.'}
        {!view.ran.length &&
          !active &&
          steps.at(-1) !== 'note' &&
          'A computed value recalculates only when it is read.'}
      </Result>
    </div>
  );
}
