import { type FormNode, field, form, group, validateWith } from '@joinbud/forms';
import { useField, useTextInput } from '@joinbud/forms/react';
import { useRenderValue } from '@joinbud/react';
import { useEffect, useState } from 'react';
import { Action, Badge, Choice, Output, Panel, type Tone } from '../kit';
import { wait } from './data-wait';

type Mode = 'change' | 'blur' | 'submit';
const tones: Record<string, Tone> = { valid: 'on', invalid: 'off', pending: 'warn' };

function createSignup(mode: Mode, log: (line: string) => void) {
  const username = validateWith(field<string>(), {
    '~standard': {
      version: 1,
      vendor: 'docs',
      async validate(value, options) {
        log(`checking "${value}"`);
        try {
          await wait(1500, options?.libraryOptions?.abortSignal as AbortSignal);
        } catch (error) {
          log(`stopped checking "${value}"`);
          throw error;
        }
        log(`checked "${value}"`);
        return value === 'ada'
          ? { issues: [{ message: 'This username is taken' }] }
          : { value: value as string };
      },
    },
  });
  const email = validateWith(field<string>(), {
    '~standard': {
      version: 1,
      vendor: 'docs',
      validate: (value) =>
        String(value).includes('@')
          ? { value: value as string }
          : { issues: [{ message: 'Enter an email address' }] },
    },
  });
  return form({
    structure: group({ username, email }),
    initialValue: () => ({ username: 'ada', email: 'ada' }),
    mode,
  });
}

function Field({ node, name, note }: { node: FormNode<string>; name: string; note: string }) {
  const binding = useField(node);
  const input = useTextInput(binding);
  const status = useRenderValue(() => node.status());
  return (
    <Panel
      title={<label htmlFor={binding.control.id}>{name}</label>}
      note={note}
      tone={tones[status]}
      aside={<Badge tone={tones[status]}>{status}</Badge>}
    >
      <input
        {...input}
        className="w-full rounded-md border bg-fd-background px-2.5 py-1.5 font-mono text-sm"
      />
      <p id={binding.errorId} className="min-h-4 text-xs">
        {binding.messages.join(' ')}
      </p>
    </Panel>
  );
}

function Signup({ mode }: { mode: Mode }) {
  const [lines, setLines] = useState<string[]>([]);
  const log = (line: string) => setLines((all) => [...all, line].slice(-6));
  const [signup] = useState(() => createSignup(mode, log));
  const status = useRenderValue(() => signup.status());
  useEffect(() => {
    signup.activate();
    return () => signup.deactivate();
  }, [signup]);

  async function validate() {
    const result = await signup.validate();
    log(`validate() returned '${result.status}'`);
  }

  return (
    <>
      <Field node={signup.fields.username} name="Username" note="Asks a server for 1.5 seconds" />
      <Field node={signup.fields.email} name="Email" note="Checked at once" />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Action onClick={validate}>validate()</Action>
        <span role="status" className="flex items-center gap-2 text-sm">
          Whole form <Badge tone={tones[status]}>{status}</Badge>
        </span>
      </div>
      <Output label="What happened, newest last">{lines.join('\n') || 'Nothing yet'}</Output>
    </>
  );
}

export default function DataFormValidation() {
  const [mode, setMode] = useState<Mode>('submit');
  return (
    <div className="grid gap-3">
      <Choice label="mode" options={['submit', 'change', 'blur']} value={mode} onChange={setMode} />
      <Signup key={mode} mode={mode} />
    </div>
  );
}
