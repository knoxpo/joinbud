import { signal } from '@joinbud/delta';
import { useRenderValue } from '@joinbud/react';
import { resource } from '@joinbud/resource';
import { useEffect, useState } from 'react';
import { Action, Badge, Choice, Columns, Output, Panel, Result, Switch, type Tone } from '../kit';
import { wait } from './data-wait';

const products = { desk: 'Desk, €480', chair: 'Chair, €120', lamp: 'Lamp, €65' };
type Product = keyof typeof products;
const tones: Record<string, Tone> = {
  loading: 'warn',
  refreshing: 'warn',
  success: 'on',
  error: 'off',
};

function createProduct(log: (line: string) => void) {
  const id = signal<Product>('desk');
  const failing = signal(false);
  let loads = 0;
  const product = resource({
    params: () => id(),
    async loader({ params, abortSignal }) {
      const load = `load ${++loads} (${params})`;
      log(`${load} started`);
      try {
        await wait(2000, abortSignal);
      } catch (error) {
        log(`${load} aborted`);
        throw error;
      }
      log(`${load} ${failing.peek() ? 'failed' : 'finished'}`);
      if (failing.peek()) throw new Error('Server error 500');
      return products[params];
    },
  });
  return { id, failing, product };
}

export default function DataResourceLifecycle() {
  const [lines, setLines] = useState<string[]>([]);
  const [{ id, failing, product }] = useState(() =>
    createProduct((line) => setLines((all) => [...all, line].slice(-6))),
  );
  const [active, setActive] = useState(false);
  const now = useRenderValue(() => ({
    id: id(),
    failing: failing(),
    status: product.status(),
    value: product.value(),
    error: product.error() as Error | undefined,
  }));
  useEffect(() => {
    if (!active) return;
    product.activate();
    return () => product.deactivate();
  }, [product, active]);
  const running = now.status === 'loading' || now.status === 'refreshing';

  return (
    <div className="grid gap-3">
      <Columns>
        <Panel tone={active ? 'on' : 'idle'}>
          <Switch label="Owner is active" checked={active} onChange={setActive} />
        </Panel>
        <Panel tone={now.failing ? 'off' : 'idle'}>
          <Switch
            label="Server fails"
            checked={now.failing}
            onChange={(value) => failing.set(value)}
          />
        </Panel>
      </Columns>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Choice
          label="Parameter: product"
          options={['desk', 'chair', 'lamp']}
          value={now.id}
          onChange={(value) => id.set(value)}
        />
        <span className="flex gap-2">
          <Action disabled={!active} onClick={() => void product.refresh()}>
            refresh()
          </Action>
          <Action disabled={!running} onClick={() => product.cancel()}>
            cancel()
          </Action>
        </span>
      </div>
      <Result
        title={
          <>
            <code>value()</code>: {now.value ?? 'undefined'}
          </>
        }
        tone={tones[now.status]}
        aside={<Badge tone={tones[now.status]}>{now.status}</Badge>}
      >
        error(): {now.error?.message ?? 'undefined'}
      </Result>
      <Output label="Loader calls, 2 seconds each, newest last">
        {lines.join('\n') || 'None. The owner is not active.'}
      </Output>
    </div>
  );
}
