import { useSyncExternalStore } from 'react';
export type Variant = 'react' | 'joinbud';
export interface Cell<T> {
  read: () => T;
  write: (value: T) => void;
  subscribe: (fn: () => void) => () => void;
}
export function cell<T>(initial: T): Cell<T> {
  let current = initial;
  const listeners = new Set<() => void>();
  return {
    read: () => current,
    write(next) {
      if (Object.is(next, current)) return;
      current = next;
      for (const notify of listeners) notify();
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
  };
}
export function useCell<T>(state: Cell<T>) {
  return useSyncExternalStore(state.subscribe, state.read);
}
export function setInput(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  if (!setter) throw new Error('Missing DOM input setter');
  setter.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}
export function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
