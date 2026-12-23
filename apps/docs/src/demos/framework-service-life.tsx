import { createInjector, inject, onActivate, onDispose, service } from '@joinbud/di';
import { useMemo, useState } from 'react';
import { Action, Badge, Columns, Output, Panel, type Tone } from '../kit';

const steps = ['get(cart)', 'activate()', 'deactivate()', 'dispose()'] as const;
type Step = (typeof steps)[number];
type State = 'Not built' | 'Built, not started' | 'Running' | 'Stopped, state kept' | 'Disposed';

const tones: Record<State, Tone> = {
  'Not built': 'idle',
  'Built, not started': 'info',
  Running: 'on',
  'Stopped, state kept': 'warn',
  Disposed: 'off',
};

/** Repeat the reader's calls on a new injector and record what its services do. */
function play(calls: readonly Step[]) {
  const log: string[] = [];
  const states: Record<'api' | 'cart', State> = { api: 'Not built', cart: 'Not built' };
  const enter = (name: 'api' | 'cart', state: State, line: string) => {
    states[name] = state;
    log.push(`  ${name}: ${line}`);
  };
  const live = (name: 'api' | 'cart') => {
    enter(name, 'Built, not started', 'factory runs');
    onActivate(() => {
      enter(name, 'Running', 'onActivate');
      return () => enter(name, 'Stopped, state kept', 'activation cleanup');
    });
    onDispose(() => enter(name, 'Disposed', 'onDispose'));
    return name;
  };
  const Api = service(() => live('api'), { name: 'Api' });
  const Cart = service(
    () => {
      inject(Api);
      return live('cart');
    },
    { name: 'Cart' },
  );
  const injector = createInjector({ providers: [Api, Cart] });
  for (const call of calls) {
    log.push(`injector.${call}`);
    const before = log.length;
    if (call === 'get(cart)') injector.get(Cart);
    if (call === 'activate()') injector.activate();
    if (call === 'deactivate()') injector.deactivate();
    if (call === 'dispose()') injector.dispose();
    if (log.length === before) log.push('  no service does anything');
  }
  const view = { log: log.join('\n'), states: { ...states } };
  injector.dispose();
  return view;
}

export default function FrameworkServiceLife() {
  const [calls, setCalls] = useState<readonly Step[]>([]);
  const view = useMemo(() => play(calls), [calls]);
  const disposed = calls.includes('dispose()');
  const status = calls.findLast((call) => call !== 'get(cart)');
  const injectorState = disposed ? 'Disposed' : status === 'activate()' ? 'Active' : 'Inactive';

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap gap-2">
        {steps.map((step) => (
          <Action key={step} disabled={disposed} onClick={() => setCalls([...calls, step])}>
            <code>{step}</code>
          </Action>
        ))}
        <Action disabled={!calls.length} onClick={() => setCalls([])}>
          Start over
        </Action>
      </div>
      <div role="status">
        <Panel title="Injector" tone="accent" aside={<Badge tone="accent">{injectorState}</Badge>}>
          <Columns>
            {(['api', 'cart'] as const).map((name) => (
              <Panel
                key={name}
                title={name}
                note={name === 'cart' ? 'Injects api' : 'Has no dependencies'}
                tone={tones[view.states[name]]}
                aside={<Badge tone={tones[view.states[name]]}>{view.states[name]}</Badge>}
              />
            ))}
          </Columns>
        </Panel>
      </div>
      <Output label="What ran">{view.log || 'Nothing yet'}</Output>
    </div>
  );
}
