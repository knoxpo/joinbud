/** Give a React screen its own service instance and read its signals from components. */
import assert from 'node:assert/strict';
import { service } from '@joinbud/di';
import {
  InjectionProvider,
  useInject,
  useSignal,
  useSignalEffect,
  useSignalValue,
} from '@joinbud/react';
import { signal } from '@joinbud/signals';
import { renderToString } from 'react-dom/server';

// #region service
// State and behavior for one editor screen.
const todoList = service(
  () => {
    const items = signal(['Write docs', 'Ship 0.1.0']);
    return {
      items,
      add: (text: string) => items.update((list) => [...list, text]),
    };
  },
  { name: 'TodoList', providedIn: null },
);
// #endregion

// #region components
function TodoCount() {
  // useInject resolves the service; useSignalValue subscribes to one of its signals.
  const { items } = useInject(todoList);
  const count = useSignalValue(items).length;
  return <h2>{`${count} todos`}</h2>;
}

function NewTodo() {
  const { add } = useInject(todoList);
  const text = useSignal('');
  // Signal-tracked effect: runs in the browser after commit, never on the server.
  useSignalEffect(() => {
    document.title = text() ? `Adding: ${text()}` : 'Todos';
  });
  return (
    <form onSubmit={() => add(text())}>
      <input onChange={(event) => text.set(event.currentTarget.value)} />
    </form>
  );
}

// Providers are compared by identity: define the array outside the component.
const screenProviders = [todoList];

export function TodoScreen() {
  // Each mounted screen owns one TodoList, created on first use and
  // disposed when the screen unmounts.
  return (
    <InjectionProvider providers={screenProviders}>
      <TodoCount />
      <NewTodo />
    </InjectionProvider>
  );
}
// #endregion

// Verification: CI renders the screen on the server, where effects do not run.
assert.equal(renderToString(<TodoScreen />), '<h2>2 todos</h2><form><input/></form>');
