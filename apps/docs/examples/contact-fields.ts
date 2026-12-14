/** Model a customer's contact preferences with an optional either-or method, named labels and fixed office hours. */
import assert from 'node:assert/strict';
import { field, form, group, nullable, record, tuple, validateWith, variant } from '@joinbud/forms';

// #region rule
// validateWith attaches a Standard Schema to one node, so its message is shown
// next to that field rather than at the top of the form.
const emailAddress = validateWith(field<string>(), {
  '~standard': {
    version: 1,
    vendor: 'contact-example',
    validate: (value) =>
      typeof value === 'string' && value.includes('@')
        ? { value }
        : { issues: [{ message: 'Enter an email address' }] },
  },
});
// #endregion

// #region shape
// A variant is one of several groups, picked by its `kind` field.
const contactMethod = variant('kind', {
  email: group({ kind: field<'email'>(), address: emailAddress }),
  phone: group({ kind: field<'phone'>(), number: field<string>() }),
});

const contactPreferences = group({
  preferred: nullable(contactMethod), // null until the customer picks a method
  labels: record(field<string>()), // any keys, e.g. { office: 'Work' }
  hours: tuple([field<number>(), field<number>()]), // [opens, closes]
});

const contact = form({
  structure: contactPreferences,
  // Without the assertion, TypeScript reads [9, 17] as number[] rather than a pair.
  initialValue: () => ({ preferred: null, labels: {}, hours: [9, 17] as [number, number] }),
});
// #endregion

// #region edit
contact.fields.labels.put('office', 'Work');

// Setting the variant builds the matching group, with its own validation.
contact.fields.preferred.setValue({ kind: 'email', address: 'billing' });
console.log((await contact.validate()).status); // 'invalid': not an email address

contact.fields.preferred.setValue({ kind: 'email', address: 'billing@northwind.test' });
console.log((await contact.validate()).status); // 'valid'

// Records and tuples expose their child nodes through controls().
const [opens, closes] = contact.fields.hours.controls();
console.log(`${opens.value()}:00 to ${closes.value()}:00`); // 9:00 to 17:00
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
try {
  contact.fields.preferred.setValue({ kind: 'email', address: '' });
  assert.equal((await contact.validate()).status, 'invalid');
  contact.fields.preferred.setValue({ kind: 'phone', number: '+1 555 0100' });
  assert.equal((await contact.validate()).status, 'valid');
  contact.fields.preferred.setValue(null);
  assert.equal((await contact.validate()).status, 'valid');
  assert.equal(closes.value(), 17);
  assert.equal(contact.fields.labels.controls().office.value(), 'Work');
} finally {
  contact.dispose();
}
