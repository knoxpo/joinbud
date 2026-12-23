import { signal } from '@joinbud/delta';
import { resource } from '@joinbud/delta/resources';
import { useDeltaScope, useDeltaValue } from '@joinbud/delta-react';
import { useState } from 'react';
import { Action, Badge, Choice, Panel, Result } from '../kit';

type Customer = 'C1' | 'C2' | 'C3';
interface Load {
  id: number;
  customer: Customer;
  aborted: boolean;
  answered: boolean;
  settle: (failed: boolean) => void;
}

export default function DeltaResource() {
  const scope = useDeltaScope();
  const [{ customer, loads, change, details }] = useState(() => {
    const customer = signal<Customer>('C1');
    const loads = signal<readonly Load[]>([]);
    const change = (id: number, changes: Partial<Load>) =>
      loads.update((all) => all.map((load) => (load.id === id ? { ...load, ...changes } : load)));
    // The reader plays the server: a request stays open until its button is pressed.
    const details = scope.run(() =>
      resource({
        source: customer,
        load: (source, { abortSignal }) =>
          new Promise<string>((resolve, reject) => {
            const id = loads.peek().length + 1;
            const settle = (failed: boolean) =>
              failed ? reject(new Error('Server error')) : resolve(`Details of ${source}`);
            loads.update((all) => [
              ...all,
              { id, customer: source, aborted: false, answered: false, settle },
            ]);
            // The signal is also aborted when a finished load is replaced; nothing is lost then.
            abortSignal?.addEventListener('abort', () => {
              if (!loads.peek().find((load) => load.id === id)?.answered)
                change(id, { aborted: true });
            });
          }),
      }),
    );
    return { customer, loads, change, details };
  });
  const selected = useDeltaValue(customer);
  const requests = useDeltaValue(loads);
  const state = useDeltaValue(details.state);

  const answer = (load: Load, failed: boolean) => {
    change(load.id, { answered: true });
    load.settle(failed);
  };

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <Choice
          label="customer, the source"
          options={['C1', 'C2', 'C3']}
          value={selected}
          onChange={(value) => customer.set(value)}
        />
        <Action onClick={details.reload}>Reload</Action>
      </div>
      <ol aria-label="Requests" className="grid gap-2">
        {/* Newest first, so a long session does not push the open request out of sight. */}
        {requests
          .slice(-4)
          .reverse()
          .map((load) => (
            <li key={load.id}>
              <Panel
                title={`Request ${load.id} for ${load.customer}`}
                dim={load.aborted}
                tone={!load.aborted && !load.answered ? 'info' : 'idle'}
                aside={
                  <Badge tone={load.aborted ? 'warn' : load.answered ? 'on' : 'info'}>
                    {load.aborted
                      ? load.answered
                        ? 'Aborted, answer dropped'
                        : 'Aborted'
                      : load.answered
                        ? 'Answered'
                        : 'In flight'}
                  </Badge>
                }
              >
                <div className="flex flex-wrap gap-2">
                  <Action disabled={load.answered} onClick={() => answer(load, false)}>
                    Answer<span className="sr-only"> request {load.id}</span>
                  </Action>
                  <Action disabled={load.answered} onClick={() => answer(load, true)}>
                    Fail<span className="sr-only"> request {load.id}</span>
                  </Action>
                </div>
              </Panel>
            </li>
          ))}
      </ol>
      <Result
        title={`status: ${state.status}`}
        tone={state.status === 'ready' ? 'on' : state.status === 'error' ? 'off' : 'info'}
      >
        <p>value: {state.value ?? 'undefined'}</p>
        <p>error: {state.error ? (state.error as Error).message : 'undefined'}</p>
      </Result>
    </div>
  );
}
