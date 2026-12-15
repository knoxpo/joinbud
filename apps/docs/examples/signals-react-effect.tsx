/** Run the same autosave effect from a React component and from a scope you own. */
import assert from 'node:assert/strict';
import { useSignalEffect } from '@joinbud/react';
import { createReactiveScope, effect, flushEffects, signal } from '@joinbud/signals';
import { renderToString } from 'react-dom/server';

// #region component react
const draft = signal('');
const savedDrafts: string[] = [];

// Defined outside the component, so React keeps the same effect between renders.
function autosave() {
  const text = draft();
  const timer = setTimeout(() => savedDrafts.push(text), 300);
  return () => clearTimeout(timer);
}

export function Autosave() {
  // Starts after mount, reruns when `draft` changes, stops on unmount.
  useSignalEffect(autosave);
  return null;
}
// #endregion

// #region scope plain
const notes = signal('');
const savedNotes: string[] = [];
const editor = createReactiveScope();

editor.run(() => {
  effect(() => {
    const text = notes();
    const timer = setTimeout(() => savedNotes.push(text), 300);
    return () => clearTimeout(timer);
  });
});

editor.activate(); // start: like mounting the component
// ...
editor.dispose(); // stop: like unmounting it
// #endregion

// Verification: effects never run during server rendering; the scope version runs here.
assert.equal(renderToString(<Autosave />), '');
assert.deepEqual(savedDrafts, []);

const preview = createReactiveScope();
preview.run(() => {
  effect(() => {
    const text = notes();
    const timer = setTimeout(() => savedNotes.push(text), 300);
    return () => clearTimeout(timer);
  });
});
preview.activate();
flushEffects(preview);
notes.set('Buy milk');
flushEffects(preview);
await new Promise((resolve) => setTimeout(resolve, 350));
preview.dispose();
assert.deepEqual(savedNotes, ['Buy milk']);
