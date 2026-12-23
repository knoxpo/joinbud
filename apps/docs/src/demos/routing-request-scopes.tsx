import { inject, onDispose, service, token } from '@joinbud/di';
import { createRequestScope, type RequestScope } from '@joinbud/ssr/server';
import { useEffect, useRef, useState } from 'react';
import { Action, Badge, Columns, Panel, type Tone } from '../kit';

const CurrentUser = token<string>('CurrentUser');
const Released = token<() => void>('Released');
const Cart = service(
  () => {
    onDispose(inject(Released));
    return { user: inject(CurrentUser), items: 0 };
  },
  { name: 'Cart', providedIn: 'root' },
);
// The mistake that request scopes prevent: one variable for every request of the process.
let shared = 0;

type State = 'open' | 'closing' | 'closed';
const tones: Record<State, Tone> = { open: 'on', closing: 'warn', closed: 'off' };

function open(user: string, changed: () => void) {
  const client = new AbortController();
  let released = false;
  let finish: (() => void) | undefined;
  const scope: RequestScope = createRequestScope(client.signal, [
    { provide: CurrentUser, useValue: user },
    {
      provide: Released,
      useValue: () => {
        released = true;
        changed();
      },
    },
  ]);
  const cart = scope.injector.get(Cart);
  return {
    cart,
    state: (): State => (released ? 'closed' : scope.signal.aborted ? 'closing' : 'open'),
    loading: () => finish !== undefined,
    add() {
      cart.items++;
      shared++;
    },
    query() {
      // This query ignores the signal, so the scope has to wait for it.
      // Leaving before it has started rejects the load, which is no error here.
      scope.load(() => new Promise<void>((resolve) => (finish = resolve))).catch(() => {});
    },
    finish() {
      finish?.();
      finish = undefined;
    },
    leave: () => client.abort(),
  };
}

function Request({ user, changed }: { user: string; changed: () => void }) {
  const [request, setRequest] = useState<ReturnType<typeof open>>();
  const live = useRef(false);
  useEffect(() => {
    live.current = true;
    const created = open(user, () => live.current && changed());
    setRequest(created);
    return () => {
      live.current = false;
      created.leave();
      created.finish();
    };
  }, [user, changed]);
  if (!request) return null;

  const state = request.state();
  const act = (action: () => void) => () => {
    action();
    changed();
  };
  return (
    <Panel
      title={`Request of ${user}`}
      tone={tones[state]}
      aside={<Badge tone={tones[state]}>{state}</Badge>}
    >
      <p role="status" className="text-sm">
        Items in the cart service of {request.cart.user}: {request.cart.items}
        <br />
        Query: {request.loading() ? 'running' : 'none running'}
        {request.loading() && state === 'closing' && ', the scope waits for it'}
      </p>
      <div className="flex flex-wrap gap-2">
        <Action disabled={state !== 'open'} onClick={act(request.add)}>
          Add an item
        </Action>
        <Action disabled={state !== 'open' || request.loading()} onClick={act(request.query)}>
          Start a query
        </Action>
        <Action disabled={!request.loading()} onClick={act(request.finish)}>
          Finish the query
        </Action>
        <Action disabled={state !== 'open'} onClick={act(request.leave)}>
          Client leaves
        </Action>
      </div>
    </Panel>
  );
}

export default function RoutingRequestScopes() {
  const [, setVersion] = useState(0);
  const changed = useRef(() => setVersion((version) => version + 1)).current;
  return (
    <div className="grid gap-3">
      <Columns>
        <Request user="Ada" changed={changed} />
        <Request user="Grace" changed={changed} />
      </Columns>
      <Panel
        title={`Items in a module variable: ${shared}`}
        note="It has no request, so it counts the items of every user."
        tone={shared ? 'warn' : 'idle'}
      />
    </div>
  );
}
