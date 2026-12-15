/** Autosave a draft with an effect, react to word counts with watch, and read without tracking. */
import assert from 'node:assert/strict';
import {
  computed,
  createReactiveScope,
  effect,
  flushEffects,
  signal,
  untracked,
  watch,
} from '@joinbud/signals';

// #region effect
const draft = signal('');
const savedDrafts: string[] = []; // stands in for a request to the server
const editor = createReactiveScope();

editor.run(() => {
  // Reruns whenever `draft` changes. The cleanup runs before the next run
  // and when the scope stops, so only the last edit in a burst is saved.
  effect(() => {
    const text = draft();
    const timer = setTimeout(() => savedDrafts.push(text), 300);
    return () => clearTimeout(timer);
  });
});
// #endregion

// #region watch
const words = computed(() => draft().split(/\s+/).filter(Boolean).length);
const activity: string[] = [];

editor.run(() => {
  // watch tracks only its source, and passes the new and previous values.
  // Signals read inside the callback are not tracked.
  watch(words, (count, previous) => {
    activity.push(`words: ${previous} → ${count}`);
  });
});
// #endregion

// #region untracked
const author = signal('Sam');

editor.run(() => {
  // Record who made each edit, without rerunning when only the author changes.
  effect(() => {
    activity.push(`${untracked(author)} edited (${draft().length} characters)`);
  });
});
// #endregion

// #region lifecycle
editor.activate(); // effects first run on a microtask after this

draft.set('Hello world');
flushEffects(editor); // run pending effects now, as you would in a test

editor.dispose(); // stop every effect and run its cleanup
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
assert.deepEqual(activity, ['Sam edited (11 characters)']);
await new Promise((resolve) => setTimeout(resolve, 350));
// Disposal cleared the pending timer, so nothing was saved.
assert.equal(savedDrafts.length, 0);

const notes = createReactiveScope();
const log: string[] = [];
notes.run(() => {
  effect(() => {
    const text = draft();
    const timer = setTimeout(() => savedDrafts.push(text), 300);
    return () => clearTimeout(timer);
  });
  watch(words, (count, previous) => {
    author(); // not tracked
    log.push(`words: ${previous} → ${count}`);
  });
  effect(() => {
    log.push(`${untracked(author)} edited (${draft().length} characters)`);
  });
});
notes.activate();
flushEffects(notes);
draft.set('Hello there world');
draft.set('Hello there, world');
flushEffects(notes);
author.set('Jo');
flushEffects(notes);
await new Promise((resolve) => setTimeout(resolve, 350));
assert.deepEqual(savedDrafts, ['Hello there, world']);
assert.deepEqual(log, ['Sam edited (11 characters)', 'words: 2 → 3', 'Sam edited (18 characters)']);
notes.dispose();
assert.throws(() => effect(() => {}), /scope\.run/);
