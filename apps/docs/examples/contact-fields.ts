/** Validate an optional contact, named aliases and a fixed pair under one explicit form shape. */
import assert from 'node:assert/strict';
import {
  field,
  form,
  group,
  nullable,
  record,
  tuple,
  type ValueOf,
  validateWith,
  variant,
} from '@joinbud/forms';

const required = validateWith(field<string>(), {
  '~standard': {
    version: 1,
    vendor: 'contact-example',
    validate: (value) =>
      typeof value === 'string' && value.trim()
        ? { value }
        : { issues: [{ message: 'Enter an address' }] },
  },
});
const method = variant('kind', {
  email: group({ kind: field<'email'>(), address: required }),
  phone: group({ kind: field<'phone'>(), number: field<string>() }),
});
const structure = group({
  preferred: nullable(method),
  aliases: record(field<string>()),
  window: tuple([field<number>(), field<number>()]),
});
const contact = form({
  structure,
  initialValue: (): ValueOf<typeof structure> => ({
    preferred: null,
    aliases: {},
    window: [9, 17],
  }),
});
try {
  contact.fields.aliases.put('office', 'Work');
  contact.fields.preferred.setValue({ kind: 'email', address: '' });
  assert.equal((await contact.validate()).status, 'invalid');
  contact.fields.preferred.setValue({ kind: 'email', address: 'office@example.test' });
  assert.equal((await contact.validate()).status, 'valid');
  assert.equal(contact.fields.window.controls()[1].value(), 17);
  assert.equal(contact.fields.aliases.controls().office.value(), 'Work');
} finally {
  contact.dispose();
}
