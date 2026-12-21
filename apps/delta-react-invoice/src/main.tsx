import { useDeltaRow, useDeltaValue } from '@joinbud/delta-react';
import { memo, StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createInvoice, type Invoice, money } from './invoice.ts';

// Each row reads only its own line: editing one quantity re-renders one row and the totals.
const Row = memo(function Row({ invoice, id }: { invoice: Invoice; id: string }) {
  const line = useDeltaRow(invoice.lines, id);
  if (!line) return null;
  return (
    <tr data-line={id}>
      <td>{line.description}</td>
      <td>
        <input
          type="number"
          min={0}
          aria-label={`Quantity of ${line.description}`}
          value={line.quantity}
          onChange={(event) => invoice.setQuantity(id, event.target.valueAsNumber)}
        />
      </td>
      <td>{money(line.unitPriceMinor)}</td>
      <td>{money(invoice.amount(line))}</td>
      <td>
        <button type="button" onClick={() => invoice.remove(id)}>
          Remove
        </button>
      </td>
    </tr>
  );
});

function Lines({ invoice }: { invoice: Invoice }) {
  // The list of keys only changes when a line is added or removed.
  const ids = useDeltaValue(invoice.lines.snapshot).map((line) => line.id);
  return (
    <table>
      <thead>
        <tr>
          <th>Item</th>
          <th>Quantity</th>
          <th>Unit price</th>
          <th>Amount</th>
          <th />
        </tr>
      </thead>
      <tbody>
        {ids.map((id) => (
          <Row key={id} invoice={invoice} id={id} />
        ))}
      </tbody>
    </table>
  );
}

function Totals({ invoice }: { invoice: Invoice }) {
  const subtotal = useDeltaValue(invoice.subtotal);
  const discount = useDeltaValue(invoice.discountMinor);
  const tax = useDeltaValue(invoice.tax);
  const total = useDeltaValue(invoice.total);
  const rate = useDeltaValue(invoice.details.field('taxBasisPoints'));
  return (
    <dl>
      <dt>Subtotal</dt>
      <dd id="subtotal">{money(subtotal)}</dd>
      <dt>Discount</dt>
      <dd>
        <input
          type="number"
          min={0}
          aria-label="Discount"
          value={discount / 100}
          onChange={(event) =>
            invoice.discountMinor.set(Math.round(event.target.valueAsNumber * 100) || 0)
          }
        />
      </dd>
      <dt>Tax ({rate / 100}%)</dt>
      <dd id="tax">{money(tax)}</dd>
      <dt>Total</dt>
      <dd id="total">
        <strong>{money(total)}</strong>
      </dd>
    </dl>
  );
}

function Largest({ invoice }: { invoice: Invoice }) {
  const top = useDeltaValue(invoice.largest.snapshot);
  return (
    <ol id="largest">
      {top.map((line) => (
        <li key={line.id}>
          {line.description}: {money(invoice.amount(line))}
        </li>
      ))}
    </ol>
  );
}

function App() {
  const [invoice] = useState(createInvoice);
  const customer = useDeltaValue(invoice.details.field('customer'));
  return (
    <main>
      <h1>Invoice for {customer}</h1>
      <label>
        Customer{' '}
        <input
          aria-label="Customer"
          value={customer}
          onChange={(event) => invoice.details.field('customer').set(event.target.value)}
        />
      </label>
      <Lines invoice={invoice} />
      <button id="add" type="button" onClick={invoice.add}>
        Add line
      </button>
      <Totals invoice={invoice} />
      <h2>Largest lines</h2>
      <Largest invoice={invoice} />
    </main>
  );
}

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
