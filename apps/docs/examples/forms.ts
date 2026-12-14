/** Edit and reconcile invoice rows, then submit the parsed output of the validated revision. */
import assert from 'node:assert/strict';
import { array, field, form, group, subform } from '@joinbud/forms';

const line = group({ sku: field<string>(), quantity: field<number>() });
const structure = group({ customer: field<string>(), lines: array(subform(line)) });
const invoice = form<typeof structure, number>({
  structure,
  initialValue: () => ({ customer: 'Nayan', lines: [{ sku: 'A', quantity: 1 }] }),
  schema: {
    '~standard': {
      version: 1,
      vendor: 'invoice-example',
      validate(input: unknown) {
        const { lines } = input as { lines: { sku: string; quantity: number }[] };
        return lines.some((row) => row.quantity < 1)
          ? { issues: [{ message: 'Quantity must be positive', path: ['lines'] }] }
          : { value: lines.reduce((total, row) => total + row.quantity, 0) };
      },
    },
  },
});
try {
  const row = invoice.fields.lines.at(0);
  row.fields.quantity.setValue(3, { source: 'user' });
  row.fields.quantity.markTouched();
  invoice.fields.lines.reconcile(
    [
      { sku: 'B', quantity: 2 },
      { sku: 'A', quantity: 3 },
    ],
    { key: (line) => line.sku, source: 'user' },
  );
  assert.equal(invoice.fields.lines.at(1), row);
  assert.equal(invoice.modified(), true);
  const sent: number[] = [];
  const submission = await invoice.submit((total) => sent.push(total));
  assert.equal(submission.status, 'valid');
  assert.deepEqual(sent, [5]);
  assert.equal(invoice.dirty(), false);
  assert.equal(row.touched(), true);
} finally {
  invoice.dispose();
}
