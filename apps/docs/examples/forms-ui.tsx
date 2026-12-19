/** Render descriptor-driven widgets and repeatable invoice lines with Form UI. */
import { array, field, form, group, type ValueOf } from '@joinbud/forms';
import { handleSubmit, useField } from '@joinbud/forms/react';
import {
  BoundField,
  Field as BuiltInField,
  Button,
  createFormUI,
  DefaultSelect,
  FieldArray,
  FieldArrayItem,
  preloadFormWidgets,
} from '@joinbud/forms/ui';
import { renderToString } from 'react-dom/server';

// #region descriptor
const line = group({
  item: field<string>({ ui: { kind: 'text', label: 'Item' } }),
  quantity: field<number | null>({ ui: { kind: 'number', label: 'Quantity' } }),
});
const structure = group({
  currency: field<string>({
    ui: {
      kind: 'select',
      label: 'Currency',
      options: [
        { value: 'USD', label: 'US dollar' },
        { value: 'INR', label: 'Indian rupee' },
      ],
    },
  }),
  notes: field<string>({ ui: { label: 'Notes' } }),
  lines: array(line),
});
const createLine = (): ValueOf<typeof line> => ({ item: '', quantity: null });
const invoice = form({
  structure,
  initialValue: () => ({
    currency: 'USD',
    notes: '',
    lines: [{ item: 'Consulting', quantity: 2 }],
  }),
});
// #endregion

// #region fields
const { Field } = createFormUI({ widgets: { select: DefaultSelect } });

function InvoiceForm() {
  const notes = useField(invoice.fields.notes);
  return (
    <form onSubmit={handleSubmit(invoice, (value) => console.log(value))}>
      <Field node={invoice.fields.currency} />
      <BoundField binding={notes} />
      <output aria-label="Character count">{notes.value.length}</output>
      <FieldArray node={invoice.fields.lines} createItem={createLine}>
        {({ rows, addButtonProps }) => (
          <>
            {rows.map((row, index) => (
              <FieldArrayItem
                key={row.id}
                node={row}
                label={`Line ${index + 1}`}
                config={{ reorder: true }}
              >
                {({ removeButtonProps, moveButtonProps, dragHandleProps }) => (
                  <>
                    <Button {...dragHandleProps}>
                      <span aria-hidden="true" className="joinbud-drag-grip" />
                    </Button>
                    <Field node={row.fields.item} />
                    <Field node={row.fields.quantity} />
                    <Button {...moveButtonProps('up')} variant="ghost">
                      Move up
                    </Button>
                    <Button {...removeButtonProps} variant="danger">
                      Remove line
                    </Button>
                  </>
                )}
              </FieldArrayItem>
            ))}
            <Button {...addButtonProps}>Add line</Button>
          </>
        )}
      </FieldArray>
      <Button type="submit" variant="primary">
        Save invoice
      </Button>
    </form>
  );
}
// #endregion

// #region positions
const lines = invoice.fields.lines;
const travel = lines.add({ item: 'Travel', quantity: 1 });
lines.addFirst({ item: 'Planning', quantity: 2 });
lines.addAt(1, { item: 'Research', quantity: 3 });
lines.removeFirst();
lines.reorder(2, 0);
lines.removeLast();
// #endregion

// #region preload
// Every built-in widget except the plain text, checkbox, switch and file inputs loads the first
// time a field of its kind renders, and shows a disabled placeholder until then. Load them
// ahead of time to skip the placeholder, and always before a synchronous server render.
await preloadFormWidgets(['number', 'select']);
// #endregion

try {
  if (lines.at(0) !== travel || !renderToString(<InvoiceForm />).includes('Travel')) {
    throw new Error('Invoice renderer lost the moved line');
  }
  const notes = form({
    structure: field<string>({ ui: { kind: 'richText', label: 'Notes' } }),
    initialValue: () => 'Net 30',
  });
  const pending = renderToString(<BuiltInField node={notes} />);
  await preloadFormWidgets(['richText']);
  const ready = renderToString(<BuiltInField node={notes} />);
  notes.dispose();
  if (!pending.includes('data-joinbud-widget="pending"') || !pending.includes('Notes'))
    throw new Error('A widget that has not loaded should render its label and a placeholder');
  if (ready.includes('data-joinbud-widget="pending"') || !ready.includes('Net 30'))
    throw new Error('A preloaded widget should render at once');
} finally {
  invoice.dispose();
}
