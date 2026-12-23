import { createHotRegistry, type HotDefinition, type HotHandle } from '@joinbud/devtools';
import { useEffect, useRef, useState } from 'react';
import { Action, Badge, Output, Panel, Result, type Tone } from '../kit';

interface Counter {
  add(): number;
}

/** One saved version of `src/counter.joinbud.ts`. */
const version = (compatibility: string, step: number): HotDefinition<Counter, number> => ({
  descriptorId: 'src/counter.joinbud.ts#Counter',
  compatibility,
  create(previous) {
    if (!step) throw new Error('step must not be 0');
    let count = previous ?? 0;
    return {
      service: {
        add: () => {
          count += step;
          return count;
        },
      },
      capture: () => count,
      activate() {},
      deactivate() {},
      dispose() {},
    };
  },
});

function start() {
  const registry = createHotRegistry({ application: 'docs', environment: 'client' });
  const handle = registry.apply(version('counter/1', 1));
  return { registry, handle, add: handle.service.add, step: 1, contract: 1 };
}
interface View {
  title: string;
  tone: Tone;
  note: string;
}
const initial: View = {
  title: 'Version 1 adds 1',
  tone: 'idle',
  note: 'The component took the add callback from the service when it mounted, and keeps it.',
};

export default function ToolsHot() {
  const app = useRef<ReturnType<typeof start>>(undefined);
  const [view, setView] = useState(initial);
  const [log, setLog] = useState<string[]>([]);
  const [stale, setStale] = useState(false);
  useEffect(() => {
    app.current = start();
    return () => app.current?.registry.dispose();
  }, []);
  const write = (line: string) => setLog((lines) => [...lines, line].slice(-6));

  function call() {
    const { current } = app;
    if (!current) return;
    try {
      write(`add() returned ${current.add()}`);
    } catch (error) {
      write(`add() threw: ${(error as Error).message}`);
    }
  }
  function save(contract: number, step: number) {
    const { current } = app;
    if (!current) return;
    let next: HotHandle<Counter> | undefined;
    try {
      next = current.registry.apply(version(`counter/${contract}`, step));
      Object.assign(current, { step, contract });
    } catch {
      // Reported by the registry below.
    }
    const [{ status, reason }] = current.registry.inspect();
    write(`saved: ${status}`);
    if (next && next !== current.handle) {
      current.handle = next;
      setStale(true);
    }
    setView({
      title:
        status === 'updated'
          ? `Replaced in place: add() now adds ${step}`
          : status === 'remount'
            ? `Replaced with fresh state: add() now adds ${step}`
            : 'The previous version keeps running',
      tone: status === 'updated' ? 'on' : status === 'remount' ? 'info' : 'warn',
      note: `${reason}.`,
    });
  }
  function remount() {
    if (app.current) app.current.add = app.current.handle.service.add;
    setStale(false);
    write('component mounted again');
  }

  return (
    <div className="grid gap-3">
      <Panel
        title="Edit the service"
        note="Each button saves another version of src/counter.joinbud.ts."
      >
        <div className="flex flex-wrap gap-2">
          <Action onClick={() => app.current && save(app.current.contract, app.current.step + 1)}>
            Compatible edit
          </Action>
          <Action
            onClick={() => app.current && save(app.current.contract + 1, app.current.step + 1)}
          >
            New compatibility string
          </Action>
          <Action onClick={() => app.current && save(app.current.contract, 0)}>
            Edit that throws
          </Action>
        </div>
      </Panel>
      <Panel
        title="The component"
        tone={stale ? 'warn' : 'idle'}
        note={
          stale
            ? 'Its callback throws until it mounts again.'
            : 'It holds the callback it was given.'
        }
        aside={<Badge tone={stale ? 'warn' : 'on'}>{stale ? 'Needs a remount' : 'Current'}</Badge>}
      >
        <div className="flex flex-wrap gap-2">
          <Action onClick={call}>Call add()</Action>
          <Action disabled={!stale} onClick={remount}>
            Mount again
          </Action>
        </div>
      </Panel>
      <Result title={view.title} tone={view.tone}>
        {view.note}
      </Result>
      <Output label="Log">{log.join('\n') || 'Nothing yet'}</Output>
    </div>
  );
}
