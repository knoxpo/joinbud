import { createReactiveScope, effect, flushEffects, signal, watch } from '@joinbud/delta';
import { useMemo, useState } from 'react';
import { Action, Badge, Columns, Panel, Switch } from '../kit';

type Step = 'title' | 'author' | 'both' | 'pause' | 'resume';

/** Repeat the reader's steps and report what the last one made the effect and the watch do. */
function play(steps: readonly Step[]) {
  let effectLog: string[] = [];
  let watchLog: string[] = [];
  const title = signal(1);
  const author = signal(1);
  const scope = createReactiveScope();
  scope.run(() => {
    effect(() => {
      const text = `title ${title()} by author ${author()}`;
      effectLog.push(`Runs with ${text}`);
      return () => {
        effectLog.push(`Cleans up ${text}`);
      };
    });
    watch(title, (now, before) => {
      watchLog.push(`Runs: title ${before} became title ${now}`);
    });
  });
  scope.activate();
  flushEffects(scope);
  for (const step of steps) {
    effectLog = [];
    watchLog = [];
    if (step === 'title' || step === 'both') title.update((n) => n + 1);
    if (step === 'author' || step === 'both') author.update((n) => n + 1);
    if (step === 'pause') scope.deactivate();
    if (step === 'resume') scope.activate();
    flushEffects(scope);
  }
  // Disposal runs the last cleanup, which is not part of the reader's step.
  const view = { effect: [...effectLog], watch: [...watchLog], title: title(), author: author() };
  scope.dispose();
  return view;
}

function Activity({ name, note, lines }: { name: string; note: string; lines: string[] }) {
  return (
    <Panel
      title={<code>{name}</code>}
      note={note}
      tone={lines.length ? 'on' : 'idle'}
      aside={!lines.length && <Badge>Did nothing</Badge>}
    >
      {lines.length > 0 && (
        <ol className="grid list-decimal gap-1 ps-5 text-sm">
          {lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ol>
      )}
    </Panel>
  );
}

export default function FrameworkEffects() {
  const [steps, setSteps] = useState<readonly Step[]>([]);
  const view = useMemo(() => play(steps), [steps]);
  const act = (step: Step) => setSteps([...steps, step]);
  const active = steps.findLast((step) => step === 'pause' || step === 'resume') !== 'pause';

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap gap-2">
        <Action onClick={() => act('title')}>Change title</Action>
        <Action onClick={() => act('author')}>Change author</Action>
        <Action onClick={() => act('both')}>Change both</Action>
      </div>
      <Switch
        label="Scope is active"
        note={`Now: title ${view.title}, author ${view.author}`}
        checked={active}
        onChange={(on) => act(on ? 'resume' : 'pause')}
      />
      <div role="status">
        <Columns>
          <Activity
            name="effect(save)"
            note="Reads title and author. Returns a cleanup."
            lines={view.effect}
          />
          <Activity
            name="watch(title, report)"
            note="Tracks title only. Gets the old and new value."
            lines={view.watch}
          />
        </Columns>
      </div>
    </div>
  );
}
