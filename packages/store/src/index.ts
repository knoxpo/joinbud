import {
  batch,
  computed,
  type ReadonlySignal,
  signal,
  type WritableSignal,
} from '@joinbud/signals';

/** Immutable snapshot facade for a named object model.
 * @typeParam T - Store model, including ordinary interface declarations. */
export interface Store<T extends object> {
  /** Current shallow-frozen state. */
  state: ReadonlySignal<Readonly<T>>;
  /** Publish changed top-level keys as one snapshot; unchanged values retain their references.
   * @param values - Partial replacement or a function producing it. */
  patch(values: Partial<T> | ((previous: Readonly<T>) => Partial<T>)): void;
  /** Derive a cached selection; unchanged results suppress value notifications.
   * @typeParam R - Selection result.
   * @param read - Synchronous projection of the snapshot.
   * @param equal - Optional result comparator. */
  select<R>(read: (state: Readonly<T>) => R, equal?: (a: R, b: R) => boolean): ReadonlySignal<R>;
  /** Run an explicit synchronous action within a notification batch.
   * @typeParam R - Action result.
   * @param execute - User-initiated changes. */
  action<R>(execute: () => R): R;
}
/** Create an independent structured store over the signal graph.
 * @typeParam T - Named model type.
 * @param initial - Initial top-level properties, shallow-copied at construction.
 * @returns A store instance suitable for an explicit request or feature owner. */
export function store<T extends object>(initial: T): Store<T> {
  if (
    initial === null ||
    typeof initial !== 'object' ||
    (Object.getPrototypeOf(initial) !== Object.prototype && Object.getPrototypeOf(initial) !== null)
  )
    throw new TypeError('A structured store requires a plain object model');
  const state = signal(Object.freeze({ ...initial }));
  return {
    state: state.asReadonly(),
    patch(changes) {
      const previous = state.peek();
      const next = typeof changes === 'function' ? changes(previous) : changes;
      if (
        Reflect.ownKeys(next).some(
          (k) =>
            !Object.hasOwn(previous, k) ||
            !Object.is(Reflect.get(previous, k), Reflect.get(next, k)),
        )
      )
        state.set(Object.freeze({ ...previous, ...next }));
    },
    select(read, equal) {
      return computed(() => read(state()), { equal });
    },
    action: batch,
  };
}

/** Reactive keyed value and ordered iteration views.
 * @typeParam K - Map key.
 * @typeParam V - Stored value. */
export interface ReactiveMap<K, V> {
  /** Number of present entries. */
  size: ReadonlySignal<number>;
  /** Keys in insertion order; value updates preserve this snapshot. */
  keys: ReadonlySignal<readonly K[]>;
  /** Ordered key/value pairs, including value updates. */
  entries: ReadonlySignal<readonly (readonly [K, V])[]>;
  /** Read and track a single key's value.
   * @param key - Key being observed. */
  get(key: K): V | undefined;
  /** Read and track membership alone.
   * @param key - Key being observed. */
  has(key: K): boolean;
  /** Insert or replace one value.
   * @param key - Entry identity.
   * @param value - New value. */
  set(key: K, value: V): void;
  /** Remove a present entry.
   * @param key - Key to remove. */
  delete(key: K): boolean;
  /** Remove every entry within one notification batch. */
  clear(): void;
}
interface Cell<V> {
  present: WritableSignal<boolean>;
  value: WritableSignal<V | undefined>;
}
/** Create a map with independent value, membership, size, key and iteration subscriptions.
 * @typeParam K - Key type.
 * @typeParam V - Value type.
 * @param initial - Optional entries in insertion order.
 * @returns A scoped map suitable for normalized entity storage. */
export function reactiveMap<K, V>(initial: Iterable<readonly [K, V]> = []): ReactiveMap<K, V> {
  const values = new Map(initial);
  const cells = new Map<K, Cell<V>>();
  const structure = signal(0),
    content = signal(0),
    size = signal(values.size);
  // Cells exist only for present keys, so probing or deleting a key retains nothing.
  // A read of an absent key tracks `structure` and reruns when any key is added.
  function cell(key: K) {
    if (!values.has(key)) {
      structure();
      return undefined;
    }
    let c = cells.get(key);
    if (!c) {
      c = { present: signal(true), value: signal(values.get(key)) };
      cells.set(key, c);
    }
    return c;
  }
  const map: ReactiveMap<K, V> = {
    size: size.asReadonly(),
    keys: computed(() => {
      structure();
      return Object.freeze([...values.keys()]);
    }),
    entries: computed(() => {
      content();
      return Object.freeze([...values].map((pair) => Object.freeze(pair)));
    }),
    get: (key) => cell(key)?.value(),
    has: (key) => cell(key)?.present() ?? false,
    set(key, value) {
      const present = values.has(key);
      if (present && Object.is(values.get(key), value)) return;
      batch(() => {
        values.set(key, value);
        cells.get(key)?.value.set(value);
        if (!present) {
          structure.update((n) => n + 1);
          size.set(values.size);
        }
        content.update((n) => n + 1);
      });
    },
    delete(key) {
      if (!values.delete(key)) return false;
      batch(() => {
        const c = cells.get(key);
        c?.present.set(false);
        c?.value.set(undefined);
        cells.delete(key);
        structure.update((n) => n + 1);
        size.set(values.size);
        content.update((n) => n + 1);
      });
      return true;
    },
    clear() {
      batch(() => {
        for (const key of values.keys()) map.delete(key);
      });
    },
  };
  return map;
}
/** Reactive membership with stable iteration order.
 * @typeParam T - Member identity type. */
export interface ReactiveSet<T> {
  /** Current membership count. */
  size: ReadonlySignal<number>;
  /** Members in insertion order. */
  values: ReadonlySignal<readonly T[]>;
  /** Track one value's membership.
   * @param value - Member to test. */
  has(value: T): boolean;
  /** Add one member.
   * @param value - Member to add. */
  add(value: T): void;
  /** Remove a member if present.
   * @param value - Member to remove. */
  delete(value: T): boolean;
  /** Remove all members in one notification batch. */
  clear(): void;
}
/** Create a set with per-member subscriptions over the same reactive map engine.
 * @typeParam T - Member type.
 * @param initial - Initial members in insertion order.
 * @returns An independent reactive set. */
export function reactiveSet<T>(initial: Iterable<T> = []): ReactiveSet<T> {
  const map = reactiveMap<T, true>(Array.from(initial, (value) => [value, true] as const));
  return {
    size: map.size,
    values: map.keys,
    has: map.has,
    add: (value) => map.set(value, true),
    delete: map.delete,
    clear: map.clear,
  };
}
