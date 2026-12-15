/** Follow an order form's state through the tree, validate it with node rules and submit it to a server that can reject it. */
import assert from 'node:assert/strict';
import { array, field, form, group, validateWith } from '@joinbud/forms';
import { signal } from '@joinbud/signals';

// #region tree
// group → array → group → fields: every level is a node with its own state.
const order = form({
  structure: group({
    customer: field<string>(),
    lines: array(group({ product: field<string>(), quantity: field<number>() })),
  }),
  initialValue: () => ({
    customer: 'Northwind Traders',
    lines: [
      { product: 'Desk', quantity: 1 },
      { product: 'Chair', quantity: 2 },
    ],
  }),
});

const chairs = order.fields.lines.at(1);
chairs.fields.quantity.setValue(4, { source: 'user' });
chairs.fields.quantity.markTouched();

// State flows up: the row, the list and the form all report the edit.
console.log(chairs.dirty(), order.fields.lines.dirty(), order.dirty()); // true true true
// Siblings are unaffected.
console.log(order.fields.lines.at(0).dirty(), order.fields.customer.touched()); // false false
// #endregion

// #region inherit
// Policies flow down: disabling the list disables every row and field in it.
order.fields.lines.setDisabled(true);
console.log(chairs.fields.quantity.disabled()); // true
console.log(order.fields.lines.status()); // 'disabled'
console.log(order.value().lines.length); // 2: disabled values stay in the value
order.fields.lines.setDisabled(false);
// #endregion

// #region baseline
// commitBaseline() accepts the current values; reset() returns to them.
order.commitBaseline();
console.log(order.dirty(), order.touched()); // false true: touched is kept

chairs.fields.quantity.setValue(10, { source: 'user' });
order.reset();
console.log(chairs.fields.quantity.value()); // 4: the accepted value
console.log(order.dirty(), order.touched()); // false false
// #endregion

// #region snapshot
// A snapshot holds plain data, node IDs and interaction flags. A form built
// from it, for example in the browser after server rendering, keeps the IDs.
const saved = order.snapshot();
const hydrated = form({
  structure: group({
    customer: field<string>(),
    lines: array(group({ product: field<string>(), quantity: field<number>() })),
  }),
  initialValue: () => ({ customer: '', lines: [] }), // ignored when a snapshot is given
  snapshot: saved,
});
console.log(hydrated.fields.lines.at(1).id === chairs.id); // true
// #endregion

// #region rule
// Any Standard Schema object is a rule. This helper builds one from a check and
// a message, so the example needs no schema library.
function rule<T>(check: (value: T) => boolean, message: string) {
  return {
    '~standard': {
      version: 1 as const,
      vendor: 'order-example',
      validate: (value: unknown) =>
        check(value as T) ? { value: value as T } : { issues: [{ message }] },
    },
  };
}
// #endregion

// #region rules
// Attach rules to the nodes they describe: one to a field, one to the whole list.
const parcelWeight = validateWith(
  field<number>(),
  rule<number>((kg) => kg > 0, 'Enter a weight'),
);
const shipment = form({
  structure: group({
    reference: field<string>(),
    parcels: validateWith(
      array(parcelWeight),
      rule<number[]>((list) => list.length > 0, 'Add at least one parcel'),
    ),
  }),
  initialValue: () => ({ reference: 'SHP-7', parcels: [] }),
});

console.log(shipment.status()); // 'unvalidated': the rules have not run yet
const checked = await shipment.validate();
console.log(checked.status); // 'invalid'
console.log(shipment.fields.parcels.errors()[0].message); // 'Add at least one parcel'
console.log(shipment.errors()); // []: errors belong to one node, status aggregates

shipment.fields.parcels.append(0, { source: 'user' });
await shipment.validate();
console.log(shipment.fields.parcels.at(0).errors()[0].message); // 'Enter a weight'
// #endregion

// #region modes
// mode: 'blur' validates after the user leaves a field, but only while the
// form is active. Activate it when the editor mounts.
const vat = form({
  structure: group({
    vatNumber: validateWith(
      field<string>(),
      rule<string>((text) => /^GB\d{9}$/.test(text), 'Enter a UK VAT number'),
    ),
  }),
  initialValue: () => ({ vatNumber: '' }),
  mode: 'blur',
  debounceMs: 100,
});

vat.activate();
vat.fields.vatNumber.setValue('GB12345', { source: 'user' });
vat.fields.vatNumber.markTouched(); // what a blur does; validation runs 100 ms later
// ...and deactivate it when the editor leaves: pending checks are cancelled.
// vat.deactivate();
// #endregion

// #region dependencies
// A rule that reads other state declares it as a third argument. While the form
// is active, a change to that state marks the rule's node unvalidated again.
const requirePurchaseOrder = signal(false);
const purchaseOrder = validateWith(
  field<string>(),
  rule<string>((po) => !requirePurchaseOrder() || po !== '', 'Enter a purchase order'),
  requirePurchaseOrder,
);
const billing = form({
  structure: group({ purchaseOrder }),
  initialValue: () => ({ purchaseOrder: '' }),
});

billing.activate();
await billing.validate(); // 'valid'
requirePurchaseOrder.set(true);
console.log(billing.status()); // 'unvalidated': run the rule again
// #endregion

// #region submit-server
// A stand-in for your API: it rejects a username that is already taken.
async function register(details: { username: string }) {
  return details.username === 'ada'
    ? [{ message: 'That username is taken', path: ['username'] }]
    : [];
}

const account = form({
  structure: group({ username: field<string>() }),
  initialValue: () => ({ username: 'ada' }),
});

// Show the server's answer on the fields, then throw so the form keeps its baseline.
async function save(details: { username: string }) {
  const problems = await register(details);
  if (problems.length) {
    account.setServerErrors(problems);
    throw new Error('Registration rejected');
  }
}

try {
  await account.submit(save);
} catch {
  console.log(account.fields.username.errors()[0].message); // 'That username is taken'
}
// #endregion

// #region results
// submit() resolves with a status. It only throws what your save function throws.
account.fields.username.setValue('augusta', { source: 'user' }); // clears the server error
const result = await account.submit(save);
switch (result.status) {
  case 'valid': // saved; the form's baseline is now the saved value
    break;
  case 'invalid': // the rules rejected it; result.issues lists why
  case 'failed': // a rule threw or timed out
    console.log(result.issues.map((issue) => issue.message));
    break;
  default: // 'cancelled', 'superseded' by a newer edit, or 'busy' with another submit
    break;
}
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
try {
  // tree, inherit, baseline, snapshot
  assert.equal(order.fields.lines.dirty(), false);
  assert.equal(chairs.fields.quantity.value(), 4);
  assert.equal(order.touched(), false);
  assert.equal(hydrated.fields.lines.at(1).id, chairs.id);
  assert.equal(hydrated.fields.lines.at(1).fields.quantity.value(), 4);
  // rules
  assert.equal(checked.status, 'invalid');
  assert.equal(shipment.status(), 'invalid');
  assert.deepEqual(shipment.errors(), []);
  assert.equal(shipment.fields.parcels.at(0).errors()[0].message, 'Enter a weight');
  shipment.fields.parcels.at(0).setValue(3.2, { source: 'user' });
  assert.equal((await shipment.validate()).status, 'valid');
  // modes
  assert.equal(vat.fields.vatNumber.status(), 'unvalidated');
  await Bun.sleep(150);
  assert.equal(vat.fields.vatNumber.status(), 'invalid');
  vat.deactivate();
  vat.fields.vatNumber.setValue('GB123456789', { source: 'user' });
  vat.fields.vatNumber.markTouched();
  await Bun.sleep(150);
  assert.equal(vat.fields.vatNumber.status(), 'unvalidated');
  // dependencies
  assert.equal(billing.status(), 'unvalidated');
  assert.equal((await billing.validate()).status, 'invalid');
  billing.deactivate();
  // submit-server and results
  assert.equal(result.status, 'valid');
  assert.deepEqual(account.fields.username.errors(), []);
  assert.equal(account.dirty(), false);
  assert.deepEqual(account.initialValue(), { username: 'augusta' });
} finally {
  for (const owner of [order, hydrated, shipment, vat, billing, account]) owner.dispose();
}
