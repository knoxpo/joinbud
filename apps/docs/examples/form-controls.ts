/** Link a field's label and validation message in server-rendered React markup. */
import assert from 'node:assert/strict';
import { field, form } from '@joinbud/forms';
import { useField, useTextInput } from '@joinbud/forms/react';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';

const customer = form({ structure: field<string>(), initialValue: () => 'Nayan' });
customer.setServerErrors([{ message: 'Customer account is pending' }]);
function Customer() {
  const binding = useField(customer);
  return createElement(
    'section',
    null,
    createElement('label', { htmlFor: binding.control.id }, 'Customer'),
    createElement('input', useTextInput(binding)),
    createElement('span', { id: binding.errorId }, binding.messages.join(' ')),
  );
}
try {
  const html = renderToString(createElement(Customer));
  const control = /<label for="([^"]+)"/.exec(html)?.[1];
  assert.ok(control);
  assert.ok(html.includes(`id="${control}"`));
  assert.ok(html.includes(`aria-describedby="${control}-errors"`));
  assert.ok(html.includes('Customer account is pending'));
  assert.ok(html.includes('value="Nayan"'));
} finally {
  customer.dispose();
}
