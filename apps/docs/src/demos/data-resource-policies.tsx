import { signal } from '@joinbud/delta';
import { useRenderValue } from '@joinbud/react';
import { createResourceCache, resource } from '@joinbud/resource';
import { useEffect, useState } from 'react';
import { Badge, Columns, Output, Panel, Result, Switch, TextField } from '../kit';
import { wait } from './data-wait';

const products = ['desk', 'desk lamp', 'floor lamp', 'chair', 'bookshelf'];
const initial = { debounce: false, retry: false, cache: false, flaky: false };
type Settings = typeof initial;

function createSearch({ debounce, retry, cache, flaky }: Settings, log: (line: string) => void) {
  const query = signal('');
  const results = resource({
    params: () => query(),
    async loader({ params, abortSignal, attempt }) {
      log(`"${params}", attempt ${attempt}`);
      await wait(400, abortSignal);
      if (flaky && attempt === 1) throw new Error('Server is busy');
      return products.filter((name) => name.includes(params));
    },
    policy: {
      debounceMs: debounce ? 500 : 0,
      maxAttempts: retry ? 3 : 1,
      retryDelayMs: (failed) => failed * 300,
      cache: cache
        ? {
            scope: createResourceCache<string[]>(),
            key: (text) => `search/${text}`,
            maxAgeMs: 60_000,
          }
        : undefined,
    },
  });
  return { query, results };
}

function Search({ settings }: { settings: Settings }) {
  const [calls, setCalls] = useState<string[]>([]);
  const [changes, setChanges] = useState(0);
  const [{ query, results }] = useState(() =>
    createSearch(settings, (line) => setCalls((all) => [...all, line])),
  );
  const now = useRenderValue(() => ({
    query: query(),
    status: results.status(),
    value: results.value(),
    error: results.error() as Error | undefined,
  }));
  useEffect(() => () => results.deactivate(), [results]);

  function type(text: string) {
    setChanges(changes + 1);
    query.set(text);
    // Activating here instead of on mount keeps the page quiet until the reader types.
    results.activate();
  }

  return (
    <>
      <TextField label="Search for lamp, desk or chair" value={now.query} onChange={type} />
      <Result
        title={now.value ? now.value.join(', ') || 'No matches' : 'No results yet'}
        tone={now.status === 'error' ? 'off' : now.status === 'success' ? 'on' : 'idle'}
        aside={<Badge>{now.status}</Badge>}
      >
        {now.error ? `error(): ${now.error.message}. ` : ''}
        Parameter changes: {changes}, loader calls: {calls.length}
      </Result>
      <Output label="Loader calls, newest last">{calls.slice(-6).join('\n') || 'None yet'}</Output>
    </>
  );
}

export default function DataResourcePolicies() {
  const [settings, setSettings] = useState(initial);
  const toggle = (id: keyof Settings, label: string, note: string) => (
    <Panel tone={settings[id] ? 'accent' : 'idle'}>
      <Switch
        label={label}
        note={note}
        checked={settings[id]}
        onChange={(value) => setSettings({ ...settings, [id]: value })}
      />
    </Panel>
  );
  return (
    <div className="grid gap-3">
      <Columns>
        {toggle('debounce', 'Debounce', 'debounceMs: 500')}
        {toggle('cache', 'Cache', 'maxAgeMs: 60000')}
        {toggle('retry', 'Retry', 'maxAttempts: 3')}
        {toggle('flaky', 'Busy server', 'Fails the first attempt of every load')}
      </Columns>
      {/* A policy is fixed when the resource is created, so a change starts a new one. */}
      <Search key={JSON.stringify(settings)} settings={settings} />
    </div>
  );
}
