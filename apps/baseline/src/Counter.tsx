import { useState, useSyncExternalStore } from 'react';

interface CounterProps {
  initial?: number;
}
function createStore(initial: number) {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    subscribe: (notify: () => void) => {
      listeners.add(notify);
      return () => {
        listeners.delete(notify);
      };
    },
    increment: () => {
      value += 1;
      for (const notify of listeners) notify();
    },
  };
}
function LocalCounter({ initial = 0 }: CounterProps) {
  const [count, setCount] = useState(initial);
  return (
    <button type="button" onClick={() => setCount((n) => n + 1)}>
      Local count {count}
    </button>
  );
}
function StoreCounter({ initial = 0 }: CounterProps) {
  const [store] = useState(() => createStore(initial));
  const count = useSyncExternalStore(store.subscribe, store.get, store.get);
  return (
    <button type="button" onClick={store.increment}>
      Store count {count}
    </button>
  );
}
export function Baseline({ initial = 0 }: CounterProps) {
  return (
    <>
      <h1>React baseline</h1>
      <LocalCounter initial={initial} />
      <StoreCounter initial={initial} />
    </>
  );
}
