import type { NodeFor } from '@joinbud/forms';
import {
  checkboxInput,
  fileInput,
  handleSubmit,
  multiSelectInput,
  radioInput,
  selectInput,
  useField,
  useNumberInput,
  useTextInput,
} from '@joinbud/forms/react';
import { InjectionProvider, useInject, useSignalValue } from '@joinbud/react';
import { StrictMode, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { invoice, type line } from './model';

interface RowProps {
  row: NodeFor<typeof line>;
  index: number;
  remove(): void;
}
function Row({ row, index, remove }: RowProps) {
  const item = useField(row.fields.item),
    quantity = useField(row.fields.quantity);
  return (
    <fieldset>
      <legend>Line {index + 1}</legend>
      <label htmlFor={item.control.id}>Item</label>
      <input {...useTextInput(item)} />
      <label htmlFor={quantity.control.id}>Quantity</label>
      <input {...useNumberInput(quantity)} />
      <span id={quantity.errorId}>{quantity.messages.join('. ')}</span>
      <button type="button" onClick={remove}>
        Remove line
      </button>
    </fieldset>
  );
}
function Editor() {
  const doc = useInject(invoice),
    f = doc.fields;
  const customer = useField(f.customer),
    due = useField(f.due),
    paid = useField(f.paid),
    currency = useField(f.currency),
    delivery = useField(f.delivery),
    tags = useField(f.tags),
    files = useField(f.attachments);
  const text = useTextInput(customer),
    date = useTextInput(due);
  const rows = useSignalValue(f.lines.controls);
  const add = useRef<HTMLButtonElement>(null);
  const [show, setShow] = useState(true),
    [result, setResult] = useState('');
  function remove(index: number) {
    const next = rows[index + 1] ?? rows[index - 1];
    f.lines.remove(rows[index].id, { source: 'user' });
    const target = next
      ? document.querySelector<HTMLElement>(
          `[data-joinbud-field="${CSS.escape(next.fields.item.id)}"]`,
        )
      : add.current;
    target?.focus();
  }
  return (
    <form
      onSubmit={handleSubmit(doc, (data) =>
        setResult(`Saved ${data.customer} with ${data.lines.length} lines`),
      )}
    >
      <h1>Invoice</h1>
      <details open>
        <summary>Customer details</summary>
        <label htmlFor={customer.control.id}>Customer</label>
        <input {...text} />
        <span id={customer.errorId}>{customer.messages.join('. ')}</span>
      </details>
      {rows.map((row, i) => (
        <Row key={row.id} row={row} index={i} remove={() => remove(i)} />
      ))}
      <button
        type="button"
        ref={add}
        onClick={() => f.lines.append({ item: '', quantity: null }, { source: 'user' })}
      >
        Add line
      </button>
      <label htmlFor={due.control.id}>Due date</label>
      <input {...date} type="date" />
      <label>
        <input {...checkboxInput(paid)} />
        Paid
      </label>
      <fieldset>
        <legend>Delivery</legend>
        <label>
          <input {...radioInput(delivery, 'email')} />
          Email
        </label>
        <label>
          <input {...radioInput(delivery, 'post')} />
          Post
        </label>
      </fieldset>
      <label>
        Currency
        <select {...selectInput(currency)}>
          <option>INR</option>
          <option>USD</option>
        </select>
      </label>
      <label>
        Tags
        <select {...multiSelectInput(tags)}>
          <option>Priority</option>
          <option>Client</option>
        </select>
      </label>
      <button type="button" onClick={() => setShow(!show)}>
        {show ? 'Hide' : 'Show'} attachments
      </button>
      {show && (
        <label>
          Attachments
          <input {...fileInput(files)} />
        </label>
      )}
      <output aria-label="Attachment names">
        {files.value.map((file) => file.name).join(', ')}
      </output>
      <output aria-label="Model customer">{customer.value}</output>
      <output aria-label="First quantity">
        {String(useSignalValue(f.lines.value)[0]?.quantity ?? 'empty')}
      </output>
      <output aria-label="Payment">
        {paid.value ? 'paid' : 'unpaid'} {delivery.value} {currency.value} {tags.value.join(',')}
      </output>
      <button type="submit">Save invoice</button>
      <p role="status">{result}</p>
    </form>
  );
}
const providers = [invoice];
const mount = document.getElementById('invoice');
if (!mount) throw new Error('Missing invoice host');
createRoot(mount).render(
  <StrictMode>
    <InjectionProvider providers={providers}>
      <Editor />
    </InjectionProvider>
  </StrictMode>,
);
