/** Give a React screen its own service instance and read its signals from components. */
import assert from 'node:assert/strict';
import { createInjector, injectable, serviceOf } from '@joinbud/di';
import { useInject, useSignal, useSignalEffect, useSignalValue, withProviders } from '@joinbud/react';
import { signal } from '@joinbud/signals';
import { renderToString } from 'react-dom/server';

// #region service
// State and behavior for one todo screen. Without `providedIn`, each screen that lists it
// gets its own instance.
@injectable()
export function createTodoList() {
  const items = signal(['Write docs', 'Ship 0.1.0']);
  return {
    items,
    add: (text: string) => items.update((list) => [...list, text]),
  };
}
export const TodoList = serviceOf(createTodoList);
// #endregion

// #region components react
function TodoCount() {
  // useInject resolves the service; useSignalValue subscribes to one of its signals.
  const { items } = useInject(TodoList);
  const count = useSignalValue(items).length;
  return <h2>{`${count} todos`}</h2>;
}

function NewTodo() {
  const { add } = useInject(TodoList);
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

// Each mounted TodoScreen owns one TodoList, created on first use and disposed when the
// screen unmounts. Everything rendered inside it shares that list.
export const TodoScreen = withProviders([TodoList], function TodoScreen() {
  return (
    <>
      <TodoCount />
      <NewTodo />
    </>
  );
});
// #endregion

// #region headless plain
// The same service without React: an injector owns the instance.
const screen = createInjector({ providers: [TodoList] });
const todos = screen.get(TodoList);
todos.add('Review the PR');
console.log(todos.items()); // ['Write docs', 'Ship 0.1.0', 'Review the PR']
screen.dispose(); // the TodoList is disposed with its owner
// #endregion

// Verification: CI renders the screen on the server, where effects do not run.
assert.equal(renderToString(<TodoScreen />), '<h2>2 todos</h2><form><input/></form>');
assert.deepEqual(todos.items(), ['Write docs', 'Ship 0.1.0', 'Review the PR']);
