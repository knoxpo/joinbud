import { useState } from 'react';
import { Badge, Choice, Columns, Output, Panel, Result, Switch } from '../kit';

/** Where `call` in `@joinbud/compute` sends a call, and what each control can then do. */
function plan(background: string, signal: boolean, timeout: boolean, workers: boolean) {
  const moved = (signal || timeout) && workers;
  const worker = background === 'unset' ? moved : background === 'true';
  if (worker && !workers) return 'failed';
  return worker ? 'worker' : 'thread';
}

export default function ToolsComputeThread() {
  const [background, setBackground] = useState<'unset' | 'true' | 'false'>('unset');
  const [signal, setSignal] = useState(false);
  const [timeout, setTimeout] = useState(false);
  const [workers, setWorkers] = useState(true);
  const place = plan(background, signal, timeout, workers);
  const options = [
    background !== 'unset' && `background: ${background}`,
    signal && 'signal',
    timeout && 'timeoutMs: 5_000',
  ].filter(Boolean);
  const worker = place === 'worker';

  return (
    <div className="grid gap-4">
      <Choice
        label="background"
        options={[['unset', 'left out'], 'true', 'false']}
        value={background}
        onChange={setBackground}
      />
      <Columns count={3}>
        <Panel>
          <Switch label="signal" checked={signal} onChange={setSignal} />
        </Panel>
        <Panel>
          <Switch label="timeoutMs" checked={timeout} onChange={setTimeout} />
        </Panel>
        <Panel>
          <Switch label="Workers exist" checked={workers} onChange={setWorkers} />
        </Panel>
      </Columns>
      <Output label="The call">
        {`await spin(2_000_000${options.length ? `, { ${options.join(', ')} }` : ''});`}
      </Output>
      <Result
        title={
          place === 'failed'
            ? 'The call rejects with TRANSPORT_ERROR'
            : worker
              ? 'Runs in the shared worker'
              : 'Runs on the calling thread'
        }
        tone={place === 'failed' ? 'off' : worker ? 'on' : 'warn'}
        aside={
          <Badge tone={worker ? 'on' : place === 'failed' ? 'off' : 'warn'}>
            {place === 'failed' ? 'Not run' : worker ? 'Page responsive' : 'Page blocked'}
          </Badge>
        }
      >
        {place === 'failed'
          ? 'background: true asks for a worker, and there is none.'
          : worker
            ? 'Calls in the worker run one at a time, in order.'
            : 'The thread does nothing else until Rust returns.'}
      </Result>
      {place !== 'failed' && (signal || timeout) && (
        <Columns>
          {signal && (
            <Panel
              title="Cancelled while running"
              note={
                worker
                  ? 'The worker is stopped and the call rejects with CANCELLED.'
                  : 'The work runs to its end. Its result is dropped and the call rejects with CANCELLED.'
              }
            />
          )}
          {timeout && (
            <Panel
              title="After 5 seconds"
              note={
                worker
                  ? 'The worker is stopped and the call rejects with TIMEOUT.'
                  : 'Nothing: timeoutMs is ignored on this thread.'
              }
            />
          )}
        </Columns>
      )}
    </div>
  );
}
