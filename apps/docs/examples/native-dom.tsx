/** Handle form events, read the DOM shim and open a portal in a native React tree. */
import assert from 'node:assert/strict';
import {
  createPortal,
  DomEvent,
  flushSync,
  mount,
  NotSupportedError,
  protocolVersion,
} from '@joinbud/native-react';
import type { NativeCommit } from '@joinbud/native-types';
import { useState } from 'react';

// #region form
// Ordinary React DOM code: a controlled field, a submit handler and a portal for the toast.
function Signup({ toastHost }: { toastHost: unknown }) {
  const [name, setName] = useState('');
  const [saved, setSaved] = useState('');
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        setSaved(name);
      }}
    >
      <label htmlFor="name">Name</label>
      <input id="name" value={name} onChange={(event) => setName(event.target.value)} />
      <button type="submit">Save</button>
      {saved && createPortal(<p role="status">Saved {saved}</p>, toastHost)}
    </form>
  );
}

const commits: NativeCommit[] = [];
let wake = () => {};
const root = mount(null, {
  onCommit(commit) {
    commits.push(commit);
    wake();
  },
  onError(error) {
    throw error;
  },
});
// Portals render above the page; document.body is the usual target.
flushSync(() => root.update(<Signup toastHost={root.document.body} />));

// Wait for the first commit newer than `revision`.
async function commitAfter(revision: number) {
  while ((commits.at(-1)?.revision ?? 0) <= revision) {
    await new Promise<void>((resolve) => {
      wake = resolve;
    });
  }
  return commits[commits.length - 1];
}
// #endregion

// #region events
// The host sends the field's text as an `input` event and a click on the button.
const first = await commitAfter(0);
const [form] = first.children;
const input = form.children.find((node) => node.tag === 'input');
const button = form.children.find((node) => node.tag === 'button');
if (!input || !button) throw new Error('form fields missing');
await root.dispatch({
  protocol: protocolVersion,
  kind: 'input',
  id: input.id,
  revision: first.revision,
  value: 'Ada',
});
const typed = await commitAfter(first.revision);
await root.dispatch({
  protocol: protocolVersion,
  kind: 'click',
  id: button.id,
  revision: typed.revision,
});
const submitted = await commitAfter(typed.revision);
console.log(submitted.children.map((node) => node.tag)); // ['form', 'native-portal']
// #endregion

// #region dom
// Libraries can query the tree and dispatch their own events through the DOM shim.
const field = root.document.getElementById('name');
console.log(field?.tagName, field?.value); // INPUT Ada
const custom = new DomEvent('focus');
field?.dispatchEvent(custom);
// Building DOM nodes outside React is not available, and says so.
try {
  root.document.createElement('div');
} catch (error) {
  console.log(error instanceof NotSupportedError); // true
}
root.unmount();
// #endregion

assert.equal(field?.value, 'Ada');
assert.deepEqual(
  submitted.children.map((node) => node.tag),
  ['form', 'native-portal'],
);
assert.equal(submitted.children[1].children[0].props?.role, 'status');
