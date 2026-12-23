import { field, form, group } from '@joinbud/forms';
import { useField, useTextInput } from '@joinbud/forms/react';
import { useRenderValue } from '@joinbud/react';
import { useId, useState } from 'react';
import { Action, Badge, Columns, Output, Panel } from '../kit';

const questions = {
  dirty: 'Has the user edited it since the last save?',
  modified: 'Does it differ from the accepted value?',
  touched: 'Has the user left the control?',
};

export default function DataFormState() {
  const id = useId();
  const [profile] = useState(() =>
    form({ structure: group({ name: field<string>() }), initialValue: () => ({ name: 'Ada' }) }),
  );
  const { name } = profile.fields;
  const input = useTextInput(useField(name));
  const now = useRenderValue(() => ({
    value: name.value(),
    initialValue: name.initialValue(),
    dirty: name.dirty(),
    modified: name.modified(),
    touched: name.touched(),
  }));

  return (
    <div className="grid gap-3">
      <div>
        <label htmlFor={id} className="mb-1 block text-sm font-medium">
          Name, edited by the user
        </label>
        <input
          {...input}
          id={id}
          className="w-full rounded-md border bg-fd-background px-2.5 py-1.5 font-mono text-sm"
        />
      </div>
      <div className="flex flex-wrap gap-2">
        <Action onClick={() => name.setValue('Grace')}>Write Grace from code</Action>
        <Action onClick={() => profile.commitBaseline()}>commitBaseline()</Action>
        <Action onClick={() => profile.reset()}>reset()</Action>
      </div>
      <div className="grid gap-2" role="status">
        {(['dirty', 'modified', 'touched'] as const).map((flag) => (
          <Panel
            key={flag}
            title={<code>{flag}</code>}
            note={questions[flag]}
            tone={now[flag] ? 'info' : 'idle'}
            aside={<Badge tone={now[flag] ? 'info' : 'idle'}>{String(now[flag])}</Badge>}
          />
        ))}
      </div>
      <Columns>
        <Output label="value">{JSON.stringify(now.value)}</Output>
        <Output label="initialValue, the baseline">{JSON.stringify(now.initialValue)}</Output>
      </Columns>
    </div>
  );
}
