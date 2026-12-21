import { observe, type ReadonlySignal } from '@joinbud/delta';
import type { Key, ReadonlyCollection } from '@joinbud/delta/collections';
import {
  customRef,
  getCurrentInstance,
  getCurrentScope,
  inject,
  onScopeDispose,
  type Ref,
  ssrContextKey,
} from 'vue';

// During server rendering nothing re-renders, and Vue does not dispose component scopes, so
// a subscription made there would outlive the request.
function onServer(): boolean {
  return getCurrentInstance() !== null && inject(ssrContextKey, null) !== null;
}

function bridge<T>(read: () => T, subscribe: (notify: () => void) => () => void): Readonly<Ref<T>> {
  if (!getCurrentScope())
    throw new Error(
      'toVueRef needs a Vue scope: call it in setup(), or inside effectScope().run()',
    );
  const server = onServer();
  let stop: (() => void) | undefined;
  const ref = customRef<T>((track, trigger) => {
    if (!server) stop = subscribe(trigger);
    return {
      get() {
        track();
        return read();
      },
      set() {
        throw new TypeError('A Delta ref is read-only: write the Delta signal instead');
      },
    };
  });
  onScopeDispose(() => stop?.());
  return ref;
}

/**
 * A read-only Vue ref that follows a Delta signal: use it in templates, `computed` and
 * `watch`. One-way; Delta owns the value. Reading it rethrows the error of a failing computed.
 * The subscription ends with the current Vue scope (a component's setup or an `effectScope`).
 * @typeParam T - Value.
 * @param source - A signal, computed, store field or collection aggregate.
 */
export function toVueRef<T>(source: ReadonlySignal<T>): Readonly<Ref<T>> {
  return bridge(
    () => source.peek(),
    (notify) => observe(source, notify),
  );
}

/**
 * A read-only Vue ref of one collection row, `undefined` while absent. A map entry per row,
 * no signal per row: the ref for the rows of a list.
 * @typeParam T - Row type.
 * @typeParam K - Key type.
 * @param source - A Delta collection.
 * @param key - Key of the row.
 */
export function toVueRow<T, K extends Key>(
  source: ReadonlyCollection<T, K>,
  key: K,
): Readonly<Ref<T | undefined>> {
  return bridge(
    () => source.get(key),
    (notify) => source.subscribeRow(key, notify),
  );
}
