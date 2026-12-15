/** Scope a service to a mounted React screen and see the injector steps that InjectionProvider and useInject perform. */
import assert from 'node:assert/strict';
import { createInjector, onActivate, onDispose, service, token } from '@joinbud/di';
import { InjectionProvider, useInject, useSignalValue } from '@joinbud/react';
import { signal } from '@joinbud/signals';
import type { ReactNode } from 'react';
import { renderToString } from 'react-dom/server';

// The regions print what happens; CI collects the lines and checks their order below.
const printed: string[] = [];
console.log = (...parts: unknown[]) => {
  printed.push(parts.join(' '));
};

// #region service
// One draft per editor screen. Its autosave runs only while the screen is mounted.
const editorDraft = service(
  () => {
    const text = signal('');
    onActivate(() => {
      const timer = setInterval(() => console.log('saving', text()), 10_000);
      console.log('autosave: on');
      return () => {
        clearInterval(timer);
        console.log('autosave: off');
      };
    });
    onDispose(() => console.log('draft: discarded'));
    return { text };
  },
  { name: 'EditorDraft' },
);
// #endregion

// #region screen react
function WordCount() {
  const { text } = useInject(editorDraft); // resolving does not subscribe
  const words = useSignalValue(text).split(/\s+/).filter(Boolean).length; // this does
  return <p>{`${words} words`}</p>;
}

// Compared by identity: define the providers once, outside the component.
const editorProviders = [editorDraft];

export function EditorScreen() {
  // Each mounted EditorScreen owns one EditorDraft.
  return (
    <InjectionProvider providers={editorProviders}>
      <WordCount />
    </InjectionProvider>
  );
}
// #endregion

// #region root react
const ApiUrl = token<string>('ApiUrl');

// An injector you create yourself. React never activates or disposes it: you do.
const app = createInjector({
  providers: [{ provide: ApiUrl, useValue: 'https://api.example.com' }],
});
app.activate();

export function AppRoot({ children }: { children: ReactNode }) {
  return <InjectionProvider injector={app}>{children}</InjectionProvider>;
}
// #endregion

// #region steps plain
// What InjectionProvider and useInject do, written out with the injector API.
const shell = createInjector();
shell.activate();

// Render: the provider creates an inactive child, and useInject stages a resolution.
const screen = shell.createChild({ providers: [editorDraft] });
const proposal = screen.beginResolution();
const draft = proposal.get(editorDraft); // the factory runs; nothing starts

// After React commits: useInject's effect publishes, then the provider's effect activates.
proposal.commit();
screen.activate(); // autosave: on

// Unmount: stop work now, dispose on the next microtask.
screen.deactivate(); // autosave: off
queueMicrotask(() => screen.dispose()); // draft: discarded
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
await Promise.resolve();
assert.deepEqual(printed.splice(0), ['autosave: on', 'autosave: off', 'draft: discarded']);
assert.equal(draft.text(), '');

// Server rendering resolves services but runs no effects, so nothing starts.
const html = renderToString(
  <AppRoot>
    <EditorScreen />
  </AppRoot>,
);
assert.equal(html, '<p>0 words</p>');
assert.deepEqual(printed, []);
assert.equal(app.get(ApiUrl), 'https://api.example.com');

// A render React abandons: the resolution is never committed, so nothing starts.
const abandoned = shell.createChild({ providers: [editorDraft] });
abandoned.beginResolution().get(editorDraft);
await Promise.resolve();
assert.deepEqual(printed, []);

// Strict Mode replays the provider effect: activate, deactivate, activate. Work restarts
// on the same instance and the scheduled disposal is cancelled by the provider.
const replay = shell.createChild({ providers: [editorDraft] });
const replayed = replay.get(editorDraft);
replay.activate();
replay.deactivate();
replay.activate();
assert.equal(replay.get(editorDraft), replayed);
assert.deepEqual(printed.splice(0), ['autosave: on', 'autosave: off', 'autosave: on']);
shell.dispose();
assert.deepEqual(printed.splice(0), ['autosave: off', 'draft: discarded']);
app.dispose();
