import { computed, type ReadonlySignal, signal, untracked, type WritableSignal } from './graph.js';

/**
 * The source and value a linked signal held before its source changed.
 * @typeParam S - Source value.
 * @typeParam T - Linked value.
 */
export interface LinkedPrevious<S, T> {
  /** The previous source value. */
  source: S;
  /** The linked value held for that source. */
  value: T;
}

/**
 * Source and reset policy of a linked signal.
 * @typeParam S - Source value.
 * @typeParam T - Linked value.
 */
export interface LinkedSignalOptions<S, T> {
  /** Tracked read; a changed result resets the linked value. */
  source: () => S;
  /** Untracked; derives the value for a new source, optionally preserving the previous one. */
  computation: (source: S, previous: LinkedPrevious<S, T> | undefined) => T;
  /** Equality of linked values. Defaults to `Object.is`. */
  equal?: (previous: T, next: T) => boolean;
}

/**
 * Writable state that resets when its source changes. A manual write holds until then.
 * @typeParam S - Source value.
 * @typeParam T - Linked value.
 * @param options - Source, computation and equality.
 * @returns A writable signal.
 */
export function linkedSignal<S, T>(options: LinkedSignalOptions<S, T>): WritableSignal<T> {
  const source = computed(options.source);
  let previous: LinkedPrevious<S, T> | undefined;
  // A fresh object per source change; a manual write is valid only for the one it was made on.
  const base = computed(() => {
    const next = source();
    const value = untracked(() => options.computation(next, previous));
    previous = { source: next, value };
    return { source: next, value };
  });
  const manual = signal<{ base: object; value: T } | undefined>(undefined);
  const value = computed(
    () => {
      const current = base();
      const written = manual();
      return written?.base === current ? written.value : current.value;
    },
    { equal: options.equal },
  );
  const set = (next: T) => {
    const current = base.peek();
    previous = { source: current.source, value: next };
    manual.set({ base: current, value: next });
  };
  return writableFrom(value, set);
}

/**
 * Give a derived value a write path. For primitives whose value is computed but settable.
 * @typeParam T - Value.
 * @param value - Tracked read.
 * @param set - Performs the write.
 * @returns A writable signal whose read-only view is `value`.
 */
export function writableFrom<T>(
  value: ReadonlySignal<T>,
  set: (next: T) => void,
): WritableSignal<T> {
  return Object.assign(() => value(), {
    peek: () => value.peek(),
    subscribe: value.subscribe.bind(value),
    set,
    update: (updater: (previous: T) => T) => set(updater(value.peek())),
    asReadonly: () => value,
  });
}

/**
 * Project one signal; an equal projection notifies nobody.
 * @typeParam S - Source value.
 * @typeParam T - Projection.
 * @param source - Tracked read.
 * @param project - Pure projection.
 * @param equal - Projection equality. Defaults to `Object.is`.
 * @returns A read-only signal of the projection.
 */
export function select<S, T>(
  source: () => S,
  project: (value: S) => T,
  equal?: (previous: T, next: T) => boolean,
): ReadonlySignal<T> {
  return computed(() => project(source()), { equal });
}

type Sources<T extends readonly unknown[]> = { readonly [K in keyof T]: () => T[K] };

function sameItems(left: readonly unknown[], right: readonly unknown[]): boolean {
  return left.length === right.length && left.every((item, index) => Object.is(item, right[index]));
}

/**
 * Read several signals as one tuple that keeps its identity while every item is unchanged.
 * @typeParam T - Tuple of values.
 * @param sources - One tracked read per item.
 * @returns A read-only signal of the tuple.
 */
export function combine<const T extends readonly unknown[]>(sources: Sources<T>): ReadonlySignal<T>;
/**
 * Project several signals into one value; `project` receives the tuple, as in `@joinbud/signals`.
 * @typeParam T - Tuple of values.
 * @typeParam R - Projection.
 * @param sources - One tracked read per item.
 * @param project - Pure projection of the tuple.
 * @returns A read-only signal of the projection.
 */
export function combine<const T extends readonly unknown[], R>(
  sources: Sources<T>,
  project: (values: T) => R,
): ReadonlySignal<R>;
export function combine<const T extends readonly unknown[], R>(
  sources: Sources<T>,
  project?: (values: T) => R,
): ReadonlySignal<T | R> {
  const tuple = computed(() => sources.map((source) => source()) as unknown as T, {
    equal: sameItems,
  });
  return project ? computed(() => project(tuple())) : tuple;
}

/**
 * Read a record of signals as one object that keeps its identity while every value is unchanged.
 * A snapshot projection, not an event-stream merge.
 * @typeParam T - Record of values.
 * @param sources - One tracked read per key.
 * @returns A read-only signal of the record.
 */
export function mergeSignals<T extends Record<string, unknown>>(
  sources: {
    readonly [K in keyof T]: () => T[K];
  },
): ReadonlySignal<T> {
  const keys = Object.keys(sources) as (keyof T)[];
  return computed(
    () => {
      const result = {} as T;
      for (const key of keys) result[key] = sources[key]();
      return result;
    },
    { equal: (left, right) => keys.every((key) => Object.is(left[key], right[key])) },
  );
}
