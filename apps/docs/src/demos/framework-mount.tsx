import { signal } from '@joinbud/delta';
import { inject, onActivate, onDispose, service, token } from '@joinbud/di';
import { InjectionProvider, useInject, useSignalValue } from '@joinbud/react';
import { useState } from 'react';
import { Action, Badge, Columns, Output, Panel, Switch } from '../kit';

const Log = service(() => signal<readonly string[]>([]), { name: 'Log', providedIn: 'root' });
const Notes = service(() => signal(0), { name: 'Notes', providedIn: 'root' });

const EditorName = token<string>('EditorName');
const Draft = service(
  () => {
    const log = inject(Log);
    const name = inject(EditorName);
    const write = (line: string) => log.update((lines) => [...lines, `${name}: ${line}`]);
    onActivate(() => {
      write('draft starts');
      return () => write('draft stops');
    });
    onDispose(() => write('draft is disposed'));
    return signal(0);
  },
  { name: 'Draft' },
);

const editors = ['Editor A', 'Editor B'].map((name) => ({
  name,
  providers: [{ provide: EditorName, useValue: name }, Draft],
}));

function Editor() {
  const draft = useInject(Draft);
  const notes = useInject(Notes);
  return (
    <>
      <p className="text-sm">
        Edits of its own draft: {useSignalValue(draft)}. Shared notes: {useSignalValue(notes)}
      </p>
      <div className="flex flex-wrap gap-2">
        <Action onClick={() => draft.update((n) => n + 1)}>Edit draft</Action>
        <Action onClick={() => notes.update((n) => n + 1)}>Add shared note</Action>
      </div>
    </>
  );
}

function Workspace() {
  const [mounted, setMounted] = useState<Record<string, boolean>>({ 'Editor A': true });
  const log = useSignalValue(useInject(Log));
  return (
    <div className="grid gap-3">
      <Columns>
        {editors.map(({ name, providers }) => (
          <Panel key={name} tone={mounted[name] ? 'on' : 'idle'} dim={!mounted[name]}>
            <Switch
              label={`Mount ${name}`}
              checked={!!mounted[name]}
              onChange={(on) => setMounted({ ...mounted, [name]: on })}
            />
            {mounted[name] ? (
              <InjectionProvider providers={providers}>
                <Editor />
              </InjectionProvider>
            ) : (
              <span>
                <Badge>No injector, no draft</Badge>
              </span>
            )}
          </Panel>
        ))}
      </Columns>
      <Output label="Latest lifecycle events">{log.slice(-6).join('\n') || 'None yet'}</Output>
    </div>
  );
}

/** The outer provider is this demo's root, so its shared services end with the demo. */
export default function FrameworkMount() {
  return (
    <InjectionProvider>
      <Workspace />
    </InjectionProvider>
  );
}
