/** Render form fields with linked labels and error messages, and submit the form from React. */
import assert from 'node:assert/strict';
import { field, form, group } from '@joinbud/forms';
import { handleSubmit, useField, useNumberInput, useTextInput } from '@joinbud/forms/react';
import { renderToString } from 'react-dom/server';

// #region model
// A form is state, not a component: create it in a module or a service,
// never during render.
const billing = form({
  structure: group({ company: field<string>(), seats: field<number | null>() }),
  initialValue: () => ({ company: 'Northwind Traders', seats: 5 }),
});
// #endregion

// #region field react
function CompanyField() {
  // useField subscribes to one node. Its ids and aria attributes link the
  // label, the input and the error message for screen readers.
  const company = useField(billing.fields.company);
  return (
    <p>
      <label htmlFor={company.control.id}>Company</label>
      <input {...useTextInput(company)} />
      <span id={company.errorId}>{company.messages.join(' ')}</span>
    </p>
  );
}
// #endregion

// #region submit react
function SeatsField() {
  // Number inputs write null while the text is empty or incomplete.
  const seats = useField(billing.fields.seats);
  return (
    <p>
      <label htmlFor={seats.control.id}>Seats</label>
      <input {...useNumberInput(seats)} />
    </p>
  );
}

export function BillingForm() {
  // handleSubmit validates, calls save with the value, and focuses the first
  // invalid field when validation fails.
  return (
    <form onSubmit={handleSubmit(billing, (details) => console.log('saving', details))}>
      <CompanyField />
      <SeatsField />
      <button type="submit">Save</button>
    </form>
  );
}
// #endregion

// #region server-errors
// Errors returned by your API attach to the field at `path`.
// The user's next edit of that field clears them.
billing.setServerErrors([{ message: 'This company already has an account', path: ['company'] }]);
// #endregion

// #region headless plain
// The same form without React: every node is a set of signals you read and write.
billing.fields.seats.setValue(8);
console.log(billing.fields.seats.value()); // 8
console.log(billing.fields.company.errors()); // the server error above
const result = await billing.validate();
console.log(result.status); // 'invalid': the server error still applies
// #endregion

// Verification: CI renders the form on the server and checks the linked markup.
try {
  const { company, seats } = billing.fields;
  assert.equal(
    renderToString(<BillingForm />),
    '<form>' +
      '<p><label for="_R_1_">Company</label>' +
      `<input id="_R_1_" data-joinbud-field="${company.id}" aria-readonly="false" aria-invalid="true" aria-describedby="_R_1_-errors" value="Northwind Traders"/>` +
      '<span id="_R_1_-errors">This company already has an account</span></p>' +
      '<p><label for="_R_2_">Seats</label>' +
      `<input id="_R_2_" data-joinbud-field="${seats.id}" aria-readonly="false" aria-invalid="false" type="text" inputMode="decimal" value="8"/></p>` +
      '<button type="submit">Save</button>' +
      '</form>',
  );
  assert.equal(result.status, 'invalid');
  // An edit by the user clears the server error on that field.
  company.setValue('Northwind Traders Ltd', { source: 'user' });
  assert.deepEqual(company.errors(), []);
} finally {
  billing.dispose();
}
