/** Build an invoice form with reusable line rows, merge rows from the server and submit a validated summary. */
import assert from 'node:assert/strict';
import { array, field, form, group, subform } from '@joinbud/forms';

// #region structure
// The structure describes the shape once. `subform` reuses the line shape:
// every row placed in the array gets its own identity and state.
const invoiceLine = group({ sku: field<string>(), quantity: field<number>() });
const invoiceShape = group({ customer: field<string>(), lines: array(subform(invoiceLine)) });
// #endregion

// #region create
// What the save function receives: a summary, not the editable rows.
interface InvoiceSummary {
  customer: string;
  units: number;
}

const invoice = form<typeof invoiceShape, InvoiceSummary>({
  structure: invoiceShape,
  // A factory, so every owner of this form starts from fresh data.
  initialValue: () => ({
    customer: 'Northwind Traders',
    lines: [{ sku: 'DESK-01', quantity: 1 }],
  }),
  // A root schema validates the whole invoice and may transform it: the form keeps
  // the editable rows, while submit() receives the InvoiceSummary returned here.
  // Any Standard Schema library works; this one is written by hand.
  schema: {
    '~standard': {
      version: 1,
      vendor: 'invoice-example',
      validate(input) {
        const { customer, lines } = input as { customer: string; lines: { quantity: number }[] };
        if (lines.some((line) => line.quantity < 1))
          return { issues: [{ message: 'Each line needs at least one item', path: ['lines'] }] };
        return { value: { customer, units: lines.reduce((sum, line) => sum + line.quantity, 0) } };
      },
    },
  },
});
// #endregion

// #region edit
// Every field is a node with its own value and interaction state.
const deskLine = invoice.fields.lines.at(0);
deskLine.fields.quantity.setValue(3, { source: 'user' }); // the React bindings pass this for you
deskLine.fields.quantity.markTouched();

console.log(invoice.dirty()); // true: the user edited something
console.log(invoice.modified()); // true: the value differs from the saved one
// #endregion

// #region reconcile
// Merge rows loaded from the server by a business key. Matched rows keep their
// handle and interaction state; unknown keys become new rows.
invoice.fields.lines.reconcile(
  [
    { sku: 'CHAIR-02', quantity: 2 },
    { sku: 'DESK-01', quantity: 3 },
  ],
  { key: (line) => line.sku, source: 'user' },
);

console.log(invoice.fields.lines.at(1) === deskLine); // true: same row, now second
console.log(deskLine.touched()); // true: its state moved with it
// #endregion

// #region submit
// submit validates this revision and passes the schema's output to your save function.
const result = await invoice.submit(async (summary) => {
  console.log(`Saving ${summary.units} units for ${summary.customer}`); // 5 units
});

console.log(result.status); // 'valid'
console.log(invoice.dirty()); // false: the saved revision is the new baseline
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
try {
  assert.equal(result.status, 'valid');
  assert.deepEqual(result.status === 'valid' && result.value, {
    customer: 'Northwind Traders',
    units: 5,
  });
  assert.equal(invoice.fields.lines.at(1), deskLine);
  assert.equal(invoice.dirty(), false);
  assert.equal(invoice.modified(), false);
  assert.equal(deskLine.touched(), true);
  invoice.fields.lines.at(0).fields.quantity.setValue(0, { source: 'user' });
  assert.equal((await invoice.validate()).status, 'invalid');
} finally {
  invoice.dispose();
}
