/** Bind native choices, attachments, a custom control, and invoice rows to form nodes in React. */
import assert from 'node:assert/strict';
import { array, field, form, group } from '@joinbud/forms';
import {
  checkboxInput,
  fileInput,
  multiSelectInput,
  radioInput,
  selectInput,
  useField,
  useTextInput,
} from '@joinbud/forms/react';
import { useSignalValue } from '@joinbud/react';
import { renderToString } from 'react-dom/server';

// #region choices
const preferences = form({
  structure: group({
    newsletter: field<boolean>(),
    plan: field<string>(),
    country: field<string>(),
    topics: field<string[]>(),
    attachments: field<File[]>(),
  }),
  initialValue: () => ({
    newsletter: true,
    plan: 'team',
    country: 'GB',
    topics: [],
    attachments: [],
  }),
});

function PreferencesFields() {
  const { newsletter, plan, country, topics, attachments } = preferences.fields;
  const newsletterField = useField(newsletter);
  const planField = useField(plan);
  const countryField = useField(country);
  const topicsField = useField(topics);
  const attachmentsField = useField(attachments);
  return (
    <fieldset>
      <input {...checkboxInput(newsletterField)} /> Send me the newsletter
      {/* One radio per option; they share the field's name. */}
      <input {...radioInput(planField, 'solo')} /> Solo
      <input {...radioInput(planField, 'team')} /> Team
      <select {...selectInput(countryField)}>
        <option value="GB">United Kingdom</option>
        <option value="IE">Ireland</option>
      </select>
      <select {...multiSelectInput(topicsField)}>
        <option value="billing">Billing</option>
        <option value="releases">Releases</option>
      </select>
      <label>
        Attachments
        <input {...fileInput(attachmentsField)} />
      </label>
    </fieldset>
  );
}
// #endregion

// #region custom
// For a control with no helper, read binding.value and call binding.write().
// write() records a user edit and ignores disabled or read-only nodes.
const review = form({
  structure: group({ rating: field<number>() }),
  initialValue: () => ({ rating: 0 }),
});

function StarRating() {
  const rating = useField(review.fields.rating);
  return (
    <fieldset>
      <legend>Rating</legend>
      {[1, 2, 3, 4, 5].map((stars) => (
        <button
          key={stars}
          type="button"
          aria-label={`${stars} stars`}
          onClick={() => rating.write(stars)}
        >
          {stars <= rating.value ? '★' : '☆'}
        </button>
      ))}
    </fieldset>
  );
}
// #endregion

// #region rows
// Key rows by node.id: it stays with the row when rows move.
const invoiceForm = form({
  structure: group({ lines: array(group({ description: field<string>() })) }),
  initialValue: () => ({ lines: [{ description: 'Hosting' }, { description: 'Support' }] }),
});
type LineNode = ReturnType<typeof invoiceForm.fields.lines.at>;

function LineRow({ line }: { line: LineNode }) {
  const description = useField(line.fields.description);
  return (
    <li>
      <input aria-label="Description" {...useTextInput(description)} />
      <button type="button" onClick={() => invoiceForm.fields.lines.remove(line.id)}>
        Remove
      </button>
    </li>
  );
}

function LineList() {
  // controls is a signal: the list renders again when rows are added, removed or moved.
  const lines = useSignalValue(invoiceForm.fields.lines.controls);
  return (
    <ul>
      {lines.map((line) => (
        <LineRow key={line.id} line={line} />
      ))}
    </ul>
  );
}
// #endregion

// Verification: CI renders the controls on the server and checks their state.
try {
  const html = renderToString(<PreferencesFields />);
  assert.match(html, /type="checkbox" checked=""/);
  assert.match(html, /type="radio" name="[^"]+" checked="" value="team"/);
  assert.match(html, /<select[^>]*multiple=""/);
  assert.match(html, /type="file"/);
  assert.equal((html.match(/data-joinbud-field=/g) ?? []).length, 6);

  assert.equal((renderToString(<StarRating />).match(/★/g) ?? []).length, 0);
  review.fields.rating.setValue(4);
  assert.equal((renderToString(<StarRating />).match(/★/g) ?? []).length, 4);

  const first = invoiceForm.fields.lines.at(0);
  invoiceForm.fields.lines.move(0, 1);
  const rows = renderToString(<LineList />);
  assert.ok(rows.indexOf('Support') < rows.indexOf('Hosting'));
  assert.equal(invoiceForm.fields.lines.at(1), first);
} finally {
  for (const owner of [preferences, review, invoiceForm]) owner.dispose();
}
