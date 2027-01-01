import {
  createReactiveScope,
  effect,
  type HostEventOf,
  type HostListenerOptions,
  type HostListenerTarget,
  hostListener,
  observe,
  type ReactiveScope,
  type ReadonlySignal,
  signal,
  type WritableSignal,
} from '@joinbud/delta';
import type { Key, ReadonlyCollection } from '@joinbud/delta/collections';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

// No DOM: a server render (renderToString, renderToPipeableStream, prerender).
const server = typeof window === 'undefined';

function useClientValue<T>(source: ReadonlySignal<T>, getServerSnapshot?: () => T): T {
  // `observe` reports failures and recoveries too; a plain `source.subscribe` says nothing
  // when a computed starts to fail, so React would never re-render into the error boundary.
  // One memo for both functions: this hook runs once per row of a list.
  const store = useMemo(
    () => ({
      subscribe: (notify: () => void) => observe(source, notify),
      snapshot: () => source.peek(),
    }),
    [source],
  );
  return useSyncExternalStore(store.subscribe, store.snapshot, getServerSnapshot ?? store.snapshot);
}

function useClientRow<T, K extends Key>(source: ReadonlyCollection<T, K>, key: K): T | undefined {
  const store = useMemo(
    () => ({
      subscribe: (notify: () => void) => source.subscribeRow(key, notify),
      snapshot: () => source.get(key),
    }),
    [source, key],
  );
  return useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
}

// On the server nothing subscribes and nothing re-renders, so the hooks just read. Chosen
// once per environment: every render of a component calls the same hooks in the same order.
function useServerValue<T>(source: ReadonlySignal<T>, getServerSnapshot?: () => T): T {
  return getServerSnapshot ? getServerSnapshot() : source.peek();
}
function useServerRow<T, K extends Key>(source: ReadonlyCollection<T, K>, key: K): T | undefined {
  return source.get(key);
}

/**
 * Read a Delta signal in a component and re-render when its value changes.
 * Works for anything signal-shaped: a signal, a computed, a store field, a collection's
 * `size`, `snapshot`, `row(key)` or aggregate.
 *
 * React owns rendering: the value is read with `peek()` as an external-store snapshot and the
 * subscription is made after commit, so an abandoned render subscribes to nothing.
 * @typeParam T - Value. Must keep its identity while unchanged, as every Delta signal does.
 * @param source - The signal to read.
 * @param getServerSnapshot - Value used for server rendering and hydration; defaults to the
 *   current value.
 * @returns The current value.
 */
export const useDeltaValue: typeof useClientValue = server ? useServerValue : useClientValue;

/**
 * Read one row of a Delta collection and re-render when that row changes, appears or leaves.
 * The hook for the rows of a list: it costs a map entry per row, where
 * `useDeltaValue(items.row(key))` creates a signal per row.
 * @typeParam T - Row.
 * @typeParam K - Key.
 * @param source - A collection or any view of one.
 * @param key - The row's key.
 * @returns The row, or `undefined` while the key is absent.
 */
export const useDeltaRow: typeof useClientRow = server ? useServerRow : useClientRow;

/**
 * A signal owned by the component: created on first render and kept for its lifetime.
 * Read it with `useDeltaValue`; pass it to children or Delta code freely.
 * @typeParam T - Value.
 * @param initial - First value; ignored after the first render.
 * @returns The same writable signal on every render.
 */
export function useDeltaSignal<T>(initial: T): WritableSignal<T> {
  return useState(() => signal(initial))[0];
}

// A scope whose component was never committed, or was unmounted, is disposed when React's
// state for it is collected. That is the only signal an abandoned render ever gives.
const collected = new FinalizationRegistry<ReactiveScope>((scope) => scope.dispose());

/**
 * A Delta scope tied to the component: create collection views, effects and resources inside
 * `scope.run(...)` (typically in a `useState` initialiser).
 *
 * The scope is active while the component is mounted. It is created inactive during render,
 * activated on commit and deactivated on unmount, so Strict Mode's extra mount and a hidden
 * subtree that is shown again both work. It is disposed when the component's state is
 * garbage collected, which also covers a render React abandoned.
 * @returns The same scope on every render.
 */
export function useDeltaScope(): ReactiveScope {
  const [holder] = useState(() => {
    const scope = createReactiveScope();
    // The token lives in React's state; the registry keeps the scope until the token goes.
    const token = {};
    collected.register(token, scope);
    return { scope, token };
  });
  useEffect(() => {
    holder.scope.activate();
    return () => holder.scope.deactivate();
  }, [holder]);
  return holder.scope;
}

/**
 * Run a Delta effect for as long as the component is mounted. It re-runs when a signal it
 * read changes, not when the component re-renders; the latest `callback` is always used.
 * @param callback - Synchronous work; may return a cleanup.
 */
// biome-ignore lint/suspicious/noConfusingVoidType: void accepts callbacks that return nothing.
export function useDeltaEffect(callback: () => void | (() => void)): void {
  const scope = useDeltaScope();
  const latest = useRef(callback);
  useEffect(() => {
    latest.current = callback;
  });
  // Registered on commit, not in render: Strict Mode runs render-time initialisers twice.
  useEffect(() => scope.run(() => effect(() => latest.current())), [scope]);
}

/**
 * Listen for a host event for as long as the component is mounted. The latest `handler` is
 * always used. The listener is attached again only when `target`, `type` or an option's value
 * changes, so keep a function target stable: a signal, or a function made outside the render.
 * An inline `() => ref.current` works but attaches again on every render.
 * @typeParam T - Listener target.
 * @typeParam K - Event name.
 * @param target - `'window'`, `'document'`, a target, or a function returning one or nothing.
 * @param type - Event name.
 * @param handler - Receives each event.
 * @param options - Passed to the host's `addEventListener`.
 */
export function useHostListener<T extends HostListenerTarget, K extends string>(
  target: T,
  type: K,
  handler: (event: HostEventOf<T, K>) => void,
  options: HostListenerOptions = {},
): void {
  const scope = useDeltaScope();
  const latest = useRef(handler);
  useEffect(() => {
    latest.current = handler;
  });
  const { capture, once, passive, signal: abort } = options;
  useEffect(
    () =>
      scope.run(() =>
        hostListener(target, type, (event: HostEventOf<T, K>) => latest.current(event), {
          capture,
          once,
          passive,
          signal: abort,
        }),
      ),
    [scope, target, type, capture, once, passive, abort],
  );
}
