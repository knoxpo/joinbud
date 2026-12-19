import '@joinbud/forms/ui/styles.css';
import { field, form, group } from '@joinbud/forms';
import { handleSubmit } from '@joinbud/forms/react';
import { Field, preloadFormWidgets } from '@joinbud/forms/ui';
import { useSignalValue } from '@joinbud/react';
import { useState } from 'react';
import { createRoot } from 'react-dom/client';

const model = form({
  structure: group({
    date: field<string>({
      ui: {
        kind: 'date',
        label: 'Service date',
        dateFormat: 'DD/MM/YYYY',
        min: '2024-02-28',
        max: '2024-03-02',
      },
    }),
  }),
  initialValue: () => ({ date: '2024-02-29' }),
});

function DateFixture() {
  const date = model.fields.date;
  const value = useSignalValue(date.value);
  const dirty = useSignalValue(date.dirty);
  const [saved, setSaved] = useState('');
  const [alternateFormat, setAlternateFormat] = useState(false);
  return (
    <form
      noValidate
      style={{ inlineSize: 'min(100%, 14rem)', marginInlineStart: 'auto' }}
      onSubmit={handleSubmit(model, ({ date }) => setSaved(date))}
    >
      <Field node={date} config={alternateFormat ? { dateFormat: 'MM.DD.YYYY' } : undefined} />
      <button type="button" onClick={() => setAlternateFormat((current) => !current)}>
        Toggle date format
      </button>
      <button type="button" onClick={() => date.reset()}>
        Reset date
      </button>
      <button type="button" onClick={() => date.setReadonly(!date.readonly.peek())}>
        Toggle read-only
      </button>
      <button type="button" onClick={() => date.setDisabled(!date.disabled.peek())}>
        Toggle disabled
      </button>
      <button type="submit">Submit date</button>
      <output aria-label="Committed date">{value}</output>
      <output aria-label="Date edits">{dirty ? 'edited' : 'clean'}</output>
      <output aria-label="Saved date">{saved}</output>
    </form>
  );
}

const root = document.getElementById('app');
if (!root) throw new Error('Missing fixture root');
// The test reads the date control at once; load it so no step meets a placeholder.
await preloadFormWidgets(['date']);
createRoot(root).render(<DateFixture />);
