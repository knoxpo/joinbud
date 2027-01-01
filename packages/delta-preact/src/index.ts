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
import { useEffect, useRef, useState } from 'preact/hooks';

// Re-render when `subscribe` reports a change, and once more if the value moved between the
// render and the subscription (it is made after commit, so a write can land in between).
function useExternal<T>(
  subscribe: (notify: () => void) => () => void,
  read: () => T,
  deps: unknown[],
): T {
  const [, setTick] = useState(0);
  const value = read();
  const latest = useRef(value);
  latest.current = value;
  useEffect(() => {
    const rerender = () => setTick((tick) => tick + 1);
    const stop = subscribe(rerender);
    try {
      if (!Object.is(read(), latest.current)) rerender();
    } catch {
      rerender();
    }
    return stop;
  }, deps);
  return value;
}

/**
 * Read a Delta signal in a component and re-render when its state changes. A failing
 * computed throws during render, to the nearest error boundary.
 * @typeParam T - Value.
 * @param source - A signal, computed, store field or collection aggregate.
 * @returns The current value.
 */
export function useDeltaValue<T>(source: ReadonlySignal<T>): T {
  return useExternal(
    (notify) => observe(source, notify),
    () => source.peek(),
    [source],
  );
}

/**
 * Read one row of a Delta collection; the hook for the rows of a list. A map entry per row,
 * no signal per row.
 * @typeParam T - Row type.
 * @typeParam K - Key type.
 * @param source - A Delta collection.
 * @param key - Key of the row.
 * @returns The row, or `undefined` while the key is absent.
 */
export function useDeltaRow<T, K extends Key>(
  source: ReadonlyCollection<T, K>,
  key: K,
): T | undefined {
  return useExternal(
    (notify) => source.subscribeRow(key, notify),
    () => source.get(key),
    [source, key],
  );
}

/**
 * A signal owned by the component, created on first render.
 * @typeParam T - Value.
 * @param initial - Value on first render; later values are ignored.
 * @returns The same signal on every render.
 */
export function useDeltaSignal<T>(initial: T): WritableSignal<T> {
  return useState(() => signal(initial))[0];
}

// A component discarded before mounting (a suspended subtree) leaves only this trace.
const collected = new FinalizationRegistry<ReactiveScope>((scope) => scope.dispose());

/**
 * A Delta scope active while the component is mounted; create views and resources inside
 * `scope.run(...)`. Disposed when the component's state is garbage collected.
 */
export function useDeltaScope(): ReactiveScope {
  const [holder] = useState(() => {
    const scope = createReactiveScope();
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
 * Run a Delta effect while the component is mounted. The latest callback is always used.
 * @param callback - Effect body; may return its cleanup.
 */
// biome-ignore lint/suspicious/noConfusingVoidType: void accepts callbacks that return nothing.
export function useDeltaEffect(callback: () => void | (() => void)): void {
  const scope = useDeltaScope();
  const latest = useRef(callback);
  latest.current = callback;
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
  latest.current = handler;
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
