/** Describe signup, invoice, catalogue, parcel, checkout and payment forms with each kind of form node. */
import assert from 'node:assert/strict';
import {
  array,
  field,
  form,
  group,
  nullable,
  record,
  subform,
  tuple,
  validateWith,
  variant,
} from '@joinbud/forms';

// #region field
// A field holds one value. An array or object value is still one value:
// the field creates no child nodes for it.
const signup = form({
  structure: group({
    email: field<string>(),
    password: field<string>({ sensitive: true }), // never written to a snapshot
    interests: field<string[]>(),
    acceptTerms: field<boolean>(),
  }),
  initialValue: () => ({ email: '', password: '', interests: [], acceptTerms: false }),
});

const interests = signup.fields.interests;
interests.setValue([...interests.value(), 'product-updates'], { source: 'user' });
console.log(interests.value()); // ['product-updates']
// #endregion

// #region group
// A group names its children. Reach them through `.fields`; the group's
// value is assembled from theirs.
const profile = form({
  structure: group({
    firstName: field<string>(),
    lastName: field<string>(),
    company: field<string>(),
  }),
  initialValue: () => ({ firstName: 'Ada', lastName: 'Lovelace', company: '' }),
});

profile.fields.company.setValue('Analytical Engines', { source: 'user' });
// patchValue writes the keys you name and leaves the others alone.
profile.patchValue({ firstName: 'Augusta' });
console.log(profile.value()); // { firstName: 'Augusta', lastName: 'Lovelace', company: 'Analytical Engines' }
// #endregion

// #region array
// An array is an ordered list of rows. Each row is a node with its own identity.
const lineItem = group({ description: field<string>(), quantity: field<number>() });
const invoiceDraft = form({
  structure: group({ number: field<string>(), lines: array(lineItem) }),
  initialValue: () => ({ number: 'INV-1042', lines: [] }),
});

const lines = invoiceDraft.fields.lines;
const hosting = lines.append({ description: 'Hosting', quantity: 12 });
lines.append({ description: 'Setup', quantity: 1 });
lines.move(1, 0); // Setup first
console.log(lines.at(1) === hosting); // true: the row moved, its node did not change
// #endregion

// #region array-replace
// Writing the whole list builds fresh rows, even when the values are equal.
// Use the row methods, or reconcile() with a key, to keep rows and their state.
lines.setValue([...lines.value()]);
console.log(hosting.isDisposed()); // true: the old handle is gone
console.log(lines.controls().map((row) => row.fields.description.value())); // ['Setup', 'Hosting']
// #endregion

// #region record
// A record is a dictionary whose keys are data: here, a product name per locale.
const product = form({
  structure: group({ sku: field<string>(), names: record(field<string>()) }),
  initialValue: () => ({ sku: 'DESK-01', names: { en: 'Standing desk' } }),
});

const names = product.fields.names;
names.put('fr', 'Bureau debout', { source: 'user' });
names.remove('en', { source: 'user' });
for (const [locale, name] of Object.entries(names.controls())) {
  console.log(locale, name.value()); // fr Bureau debout
}
// #endregion

// #region tuple
// A tuple has a fixed number of positions, each with its own type.
const parcel = form({
  structure: group({ weight: tuple([field<number>(), field<'kg' | 'lb'>()]) }),
  // Without the assertion, TypeScript reads the literal as an array, not a pair.
  initialValue: () => ({ weight: [2.5, 'kg'] as [number, 'kg' | 'lb'] }),
});

const [amount, unit] = parcel.fields.weight.controls();
amount.setValue(5.5, { source: 'user' });
unit.setValue('lb', { source: 'user' });
console.log(parcel.value().weight); // [5.5, 'lb']
// #endregion

// #region nullable
// null means "ship to the billing address"; a value builds the address group.
const postalAddress = group({ street: field<string>(), city: field<string>() });
const checkout = form({
  structure: group({ billing: postalAddress, shipping: nullable(postalAddress) }),
  initialValue: () => ({ billing: { street: '1 Main St', city: 'Leeds' }, shipping: null }),
});

const shipping = checkout.fields.shipping;
console.log(shipping.branch()); // null
shipping.setValue({ street: '', city: '' }, { source: 'user' });
shipping.branch()?.fields.city.setValue('York', { source: 'user' });
console.log(checkout.value().shipping); // { street: '', city: 'York' }
// #endregion

// #region variant
// A variant is one of several groups. The `method` field picks the branch,
// and every branch includes it.
const payment = form({
  structure: variant('method', {
    card: group({ method: field<'card'>(), cardNumber: field<string>(), expiry: field<string>() }),
    bank: group({ method: field<'bank'>(), iban: field<string>() }),
  }),
  initialValue: () => ({ method: 'card' as const, cardNumber: '', expiry: '' }),
});

// Changing the discriminator replaces the branch with a fresh group.
payment.setValue({ method: 'bank', iban: '' }, { source: 'user' });
const branch = payment.branch();
if ('iban' in branch.fields) branch.fields.iban.setValue('GB33BUKB20201555555555');
console.log(payment.value()); // { method: 'bank', iban: 'GB33BUKB20201555555555' }
// #endregion

// #region subform
// Describe an address once and place it twice. Each placement builds its own
// nodes, so editing one leaves the other untouched.
const contactAddress = group({ line1: field<string>(), city: field<string>() });
const order = form({
  structure: group({
    billingAddress: subform(contactAddress),
    deliveryAddress: subform(contactAddress),
  }),
  initialValue: () => ({
    billingAddress: { line1: '1 Main St', city: 'Leeds' },
    deliveryAddress: { line1: '1 Main St', city: 'Leeds' },
  }),
});

order.fields.deliveryAddress.fields.city.setValue('York', { source: 'user' });
console.log(order.fields.billingAddress.dirty()); // false
console.log(order.fields.deliveryAddress.dirty()); // true
// #endregion

// #region subform-rule
// validateWith returns a new descriptor, so a rule added to one placement
// does not apply to the other placements of the same shape.
const deliveryOnly = validateWith(subform(contactAddress), {
  '~standard': {
    version: 1,
    vendor: 'checkout-example',
    validate: (value) =>
      (value as { city: string }).city === 'Atlantis'
        ? { issues: [{ message: 'We do not deliver there' }] }
        : { value },
  },
});
const shipment = form({
  structure: group({ from: subform(contactAddress), to: deliveryOnly }),
  initialValue: () => ({
    from: { line1: 'Harbour Rd', city: 'Atlantis' },
    to: { line1: 'Harbour Rd', city: 'Atlantis' },
  }),
});
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
try {
  // field
  assert.deepEqual(interests.value(), ['product-updates']);
  assert.equal(signup.dirty(), true);
  assert.equal('append' in interests, false);
  assert.throws(() => signup.snapshot(), /Sensitive/);
  // group
  assert.deepEqual(profile.value(), {
    firstName: 'Augusta',
    lastName: 'Lovelace',
    company: 'Analytical Engines',
  });
  // array
  assert.equal(hosting.isDisposed(), true);
  assert.deepEqual(invoiceDraft.value().lines, [
    { description: 'Setup', quantity: 1 },
    { description: 'Hosting', quantity: 12 },
  ]);
  assert.throws(() => hosting.fields.quantity.setValue(2), /FORM_NODE_DISPOSED/);
  // record
  assert.deepEqual(product.value().names, { fr: 'Bureau debout' });
  assert.deepEqual(Object.keys(names.controls()), ['fr']);
  // tuple
  assert.deepEqual(parcel.value().weight, [5.5, 'lb']);
  assert.throws(() => parcel.fields.weight.setValue([1] as never), /Invalid ordered form shape/);
  // nullable
  assert.deepEqual(checkout.value().shipping, { street: '', city: 'York' });
  const address = shipping.branch();
  shipping.setValue(null, { source: 'user' });
  assert.equal(shipping.branch(), null);
  assert.equal(address?.isDisposed(), true);
  // variant
  assert.deepEqual(payment.value(), { method: 'bank', iban: 'GB33BUKB20201555555555' });
  const bank = payment.branch();
  payment.setValue({ method: 'bank', iban: 'DE89370400440532013000' });
  assert.equal(payment.branch(), bank); // same branch: updated in place
  payment.setValue({ method: 'card', cardNumber: '', expiry: '' });
  assert.equal(bank.isDisposed(), true);
  assert.throws(() => payment.setValue({ method: 'cash' } as never), /Unknown form branch/);
  // subform
  assert.equal(subform(contactAddress), contactAddress);
  assert.equal(order.fields.billingAddress.fields.city.value(), 'Leeds');
  assert.notEqual(order.fields.billingAddress.id, order.fields.deliveryAddress.id);
  const checked = await shipment.validate();
  assert.equal(checked.status, 'invalid');
  assert.deepEqual(shipment.fields.from.errors(), []);
  assert.equal(shipment.fields.to.errors()[0].message, 'We do not deliver there');
} finally {
  for (const owner of [signup, profile, invoiceDraft, product, parcel, checkout, payment, order]) {
    owner.dispose();
  }
  shipment.dispose();
}
