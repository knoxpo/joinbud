import { field, form, group, validateWith } from '@joinbud/forms';
import { useField, useTextInput } from '@joinbud/forms/react';
import { useRenderValue } from '@joinbud/react';
import { useEffect, useRef, useState } from 'react';
import { Action, Badge, Choice, Columns, Output, Panel } from '../kit';

type Outcome = 'accepts' | 'refuses' | 'offline';

const createAccount = () =>
  form({
    structure: group({
      username: validateWith(field<string>(), {
        '~standard': {
          version: 1,
          vendor: 'docs',
          validate: (value) =>
            value ? { value: value as string } : { issues: [{ message: 'Enter a username' }] },
        },
      }),
    }),
    initialValue: () => ({ username: 'ada' }),
  });

export default function DataFormSubmit() {
  const [account] = useState(createAccount);
  const [outcome, setOutcome] = useState<Outcome>('accepts');
  const [lines, setLines] = useState<string[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const binding = useField(account.fields.username);
  const input = useTextInput(binding);
  const now = useRenderValue(() => ({
    submitting: account.submitting(),
    dirty: account.dirty(),
    baseline: account.initialValue(),
  }));
  const log = (line: string) => setLines((all) => [...all, line].slice(-7));
  useEffect(
    () => () => {
      clearTimeout(timer.current);
      account.deactivate();
    },
    [account],
  );

  async function submit() {
    log('submit() called');
    try {
      const result = await account.submit(async (value) => {
        log(`  rules passed, save(${JSON.stringify(value)})`);
        await new Promise((resolve) => {
          timer.current = setTimeout(resolve, 2000);
        });
        if (outcome === 'offline') throw new Error('No connection');
        if (outcome === 'refuses') {
          account.setServerErrors([{ message: 'Username is taken', path: ['username'] }]);
          throw new Error('Refused by the server');
        }
      });
      log(`  returned '${result.status}'`);
    } catch (error) {
      log(`  rejected: ${(error as Error).message}`);
    }
  }

  return (
    <div className="grid gap-3">
      <Choice
        label="The server"
        options={[
          ['accepts', 'Accepts the save'],
          ['refuses', 'Refuses the username'],
          ['offline', 'Cannot be reached'],
        ]}
        value={outcome}
        onChange={setOutcome}
      />
      <Panel
        title={<label htmlFor={binding.control.id}>Username</label>}
        tone={binding.messages.length ? 'off' : 'idle'}
        aside={
          <span role="status" className="flex flex-wrap gap-1">
            <Badge tone={now.submitting ? 'warn' : 'idle'}>
              submitting: {String(now.submitting)}
            </Badge>
            <Badge tone={now.dirty ? 'info' : 'idle'}>dirty: {String(now.dirty)}</Badge>
          </span>
        }
      >
        <input
          {...input}
          className="w-full rounded-md border bg-fd-background px-2.5 py-1.5 font-mono text-sm"
        />
        <p id={binding.errorId} className="min-h-4 text-xs">
          {binding.messages.join(' ')}
        </p>
      </Panel>
      <div>
        <Action onClick={submit}>submit(save), takes 2 seconds</Action>
      </div>
      <Columns>
        <Output label="What happened, newest last">{lines.join('\n') || 'Nothing yet'}</Output>
        <Output label="Accepted baseline">{JSON.stringify(now.baseline)}</Output>
      </Columns>
    </div>
  );
}
