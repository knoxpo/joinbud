import { createReactiveScope, effect, flushEffects, signal } from '@joinbud/delta';
import { useEffect, useState } from 'react';
import { Action, Badge, Columns, Output, Panel } from '../kit';

type State = 'inactive' | 'active' | 'disposed';
const names = ['app', 'page'] as const;

function createScopes() {
  const count = signal(1);
  const log: string[] = [];
  const app = createReactiveScope();
  const scopes = { app, page: createReactiveScope({ parent: app }) };
  const states: Record<(typeof names)[number], State> = { app: 'inactive', page: 'inactive' };
  for (const name of names)
    scopes[name].run(() => {
      effect(() => {
        const value = count();
        log.push(`${name}: effect ran, count is ${value}`);
        return () => log.push(`${name}: cleanup for count ${value}`);
      });
      scopes[name].onDispose(() => {
        states[name] = 'disposed';
        log.push(`${name}: onDispose ran`);
      });
    });
  return { count, log, scopes, states };
}

export default function DeltaScope() {
  const [model, setModel] = useState(createScopes);
  const { count, scopes, states } = model;
  const [log, setLog] = useState<string[]>([]);
  useEffect(
    () => () => {
      for (const name of names) model.scopes[name].deactivate();
    },
    [model],
  );

  /** Do one thing, run the queued effects now, and show what that printed. */
  const act = (change: () => void) => {
    model.log.length = 0;
    change();
    for (const name of names) flushEffects(scopes[name]);
    setLog([...model.log]);
  };
  const move = (name: (typeof names)[number], to: 'activate' | 'deactivate') => {
    act(() => {
      scopes[name][to]();
      states[name] = to === 'activate' ? 'active' : 'inactive';
    });
  };

  return (
    <div className="grid gap-3">
      <Columns>
        {names.map((name) => {
          const state = states[name];
          const label = <span className="sr-only"> {name}</span>;
          return (
            <Panel
              key={name}
              title={name === 'app' ? 'app, the parent scope' : 'page, its child scope'}
              note="Owns one effect that reads count"
              tone={state === 'active' ? 'on' : state === 'disposed' ? 'off' : 'idle'}
              aside={
                <Badge tone={state === 'active' ? 'on' : state === 'disposed' ? 'off' : 'idle'}>
                  {state}
                </Badge>
              }
            >
              <div className="grid grid-cols-2 gap-2">
                <Action
                  disabled={state === 'disposed'}
                  onClick={() => move(name, state === 'active' ? 'deactivate' : 'activate')}
                >
                  {state === 'active' ? 'Deactivate' : 'Activate'}
                  {label}
                </Action>
                <Action
                  disabled={state === 'disposed'}
                  onClick={() => act(() => scopes[name].dispose())}
                >
                  Dispose{label}
                </Action>
              </div>
            </Panel>
          );
        })}
      </Columns>
      <div className="flex flex-wrap items-center gap-2">
        <Action onClick={() => act(() => count.update((value) => value + 1))}>
          Add 1 to count
        </Action>
        <Action
          onClick={() => {
            setModel(createScopes());
            setLog([]);
          }}
        >
          Start again
        </Action>
        <span className="text-sm">count is {count.peek()}</span>
      </div>
      <div role="status">
        <Output label="What the last action ran">{log.join('\n') || 'Nothing ran'}</Output>
      </div>
    </div>
  );
}
