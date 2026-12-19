/** Mount a React tree without a window, read its committed host nodes and deliver a click. */
import assert from 'node:assert/strict';
import { mount, protocolVersion } from '@joinbud/native-react';
import type { NativeCommit, NativeHostNode } from '@joinbud/native-types';
import { useState } from 'react';

// #region mount
function Counter({ label }: { label: string }) {
  const [count, setCount] = useState(0);
  return (
    <button type="button" onClick={() => setCount(count + 1)}>
      {label}: {count}
    </button>
  );
}

const commits: NativeCommit[] = [];
const errors: unknown[] = [];
let wake = () => {};

// `mount` renders into plain data. The native host draws each commit; here an array collects them.
const root = mount(<Counter label="Clicks" />, {
  onCommit(commit) {
    commits.push(commit);
    wake();
  },
  onError(error) {
    errors.push(error);
  },
});

// React commits asynchronously, so wait for the first commit newer than `revision`.
async function commitAfter(revision: number) {
  while ((commits.at(-1)?.revision ?? 0) <= revision) {
    await new Promise<void>((resolve) => {
      wake = resolve;
    });
  }
  return commits[commits.length - 1];
}

// A commit is the complete tree: every node has an ID that stays the same while it is mounted.
const textOf = (node: NativeHostNode): string => node.text ?? node.children.map(textOf).join('');
const first = await commitAfter(0);
const button = first.children[0];
console.log(first.revision, button.tag, button.clickable, textOf(button)); // 1 button true Clicks: 0
// #endregion

// #region dispatch
// The host reports a click with the node's ID and the revision it was drawn from.
const click = {
  protocol: protocolVersion,
  kind: 'click',
  id: button.id,
  revision: first.revision,
} as const;
const delivered = await root.dispatch(click); // true: the handler ran
const second = await commitAfter(first.revision);
console.log(textOf(second.children[0])); // Clicks: 1

// The same click now names an older commit. It is refused, so a slow host cannot click twice.
const repeated = await root.dispatch(click); // false
// #endregion

// #region update
// `update` reconciles a new tree against the current one: the button keeps its ID and its state.
root.update(<Counter label="Orders" />);
const third = await commitAfter(second.revision);
console.log(third.children[0].id === button.id, textOf(third.children[0])); // true Orders: 1

// `unmount` releases the handlers and commits an empty tree. Later events return false.
root.unmount();
const afterUnmount = await root.dispatch({ ...click, revision: third.revision }); // false
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
assert.equal(first.revision, 1);
assert.equal(first.protocol, protocolVersion);
assert.equal(button.tag, 'button');
assert.equal(button.clickable, true);
assert.equal(textOf(button), 'Clicks: 0');
assert.equal(delivered, true);
assert.equal(textOf(second.children[0]), 'Clicks: 1');
assert.equal(repeated, false);
assert.equal(third.children[0].id, button.id);
assert.equal(textOf(third.children[0]), 'Orders: 1');
assert.equal(afterUnmount, false);
assert.deepEqual(commits.at(-1)?.children, []);
assert.throws(() => root.update(null), /unmounted/);
assert.deepEqual(errors, []);
