import { field, form, group } from '@joinbud/forms';
import { Field } from '@joinbud/forms/ui';

// A form with only text fields: the built-in date, choice, rich text and matrix widgets must
// stay out of the code loaded with the page.
const model = form({
  structure: group({ customer: field<string>({ ui: { kind: 'text', label: 'Customer' } }) }),
  initialValue: () => ({ customer: '' }),
});

(globalThis as { formUIForSizeProbe?: unknown }).formUIForSizeProbe = () => (
  <Field node={model.fields.customer} />
);
