import { batch } from '@joinbud/signals';
import type { FieldDraft } from './contracts.js';
import { DISABLED, type DraftStore, inheritedOf, live, READONLY, type State } from './tree.js';

interface DraftEditor {
  message?: string;
  onReset(): void;
}

function store(): DraftStore & { editors: Map<State, Set<DraftEditor>> } {
  const editors = new Map<State, Set<DraftEditor>>();
  return {
    editors,
    nodes: () => editors.keys(),
    delete: (n) => {
      editors.delete(n);
    },
    messages(n) {
      let messages: string[] | undefined;
      for (const { message } of editors.get(n) ?? []) {
        if (message === undefined) continue;
        messages ??= [];
        messages.push(message);
      }
      return messages;
    },
    reset(n) {
      const registered = editors.get(n);
      if (!registered) return false;
      let changed = false;
      for (const editor of registered) {
        if (editor.message !== undefined) changed = true;
        editor.message = undefined;
        queueMicrotask(() => {
          if (n.alive && registered.has(editor)) editor.onReset();
        });
      }
      return changed;
    },
  };
}

/** Attach an editor whose unparsed text can block the form's submission.
 * @param n - Node the editor writes to.
 * @param onReset - Called when the model replaces the editor's text.
 * @returns Operations for reporting the draft's problem and detaching the editor. */
export function registerDraft(n: State, onReset: () => void): FieldDraft {
  live(n);
  n.ctx.drafts ??= store();
  const { editors } = n.ctx.drafts as ReturnType<typeof store>;
  const existing = editors.get(n);
  const registered = existing ?? new Set<DraftEditor>();
  if (!existing) editors.set(n, registered);
  const editor: DraftEditor = { onReset };
  registered.add(editor);
  return {
    setIssue(message) {
      if (!n.alive || !registered.has(editor) || editor.message === message) return;
      if (message !== undefined && inheritedOf(n).peek() & (DISABLED | READONLY)) return;
      editor.message = message;
      batch(n.ctx.edit);
    },
    dispose() {
      if (!n.alive || !registered.delete(editor)) return;
      if (!registered.size) editors.delete(n);
      if (editor.message !== undefined) batch(n.ctx.edit);
    },
  };
}
