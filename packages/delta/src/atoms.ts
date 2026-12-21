import { batch, computed, type ReadonlySignal, signal, type WritableSignal } from './graph.js';
import type { ReactiveScope } from './scope.js';

/** Reads the value an atom has in the store being evaluated. */
export type AtomGetter = <T>(atom: Atom<T> | DerivedAtom<T>) => T;
/** Writes a writable atom in the store running the action. */
export type AtomSetter = <T>(atom: Atom<T>, value: T) => void;

/**
 * Immutable description of a writable value. Holds no value itself.
 * @typeParam T - Value.
 */
export interface Atom<T> {
  /** Discriminant. */
  readonly kind: 'atom';
  /** Value of each new instance. */
  readonly initial: T;
}
/**
 * Immutable description of a value derived from other atoms.
 * @typeParam T - Value.
 */
export interface DerivedAtom<T> {
  /** Discriminant. */
  readonly kind: 'derived';
  /** Pure derivation; reads atoms through `get`. */
  readonly read: (get: AtomGetter) => T;
}
/**
 * Immutable description of a write that may touch several atoms as one batch.
 * @typeParam A - Arguments.
 * @typeParam R - Result.
 */
export interface AtomAction<A extends unknown[], R> {
  /** Discriminant. */
  readonly kind: 'action';
  /** Performs the write with `get` and `set` for the running store. */
  readonly write: (context: { get: AtomGetter; set: AtomSetter }, ...args: A) => R;
}

/**
 * Describe a writable value. Each atom store holds its own instance.
 * @typeParam T - Value.
 * @param initial - Value of each new instance.
 * @returns The descriptor.
 */
export function atom<T>(initial: T): Atom<T> {
  return Object.freeze({ kind: 'atom', initial });
}
/**
 * Describe a derived value. It reads only atoms of the store it is bound in.
 * @typeParam T - Value.
 * @param read - Pure derivation; reads atoms through `get`.
 * @returns The descriptor.
 */
export function atomDerive<T>(read: (get: AtomGetter) => T): DerivedAtom<T> {
  return Object.freeze({ kind: 'derived', read });
}
/**
 * Describe a multi-atom write.
 * @typeParam A - Arguments.
 * @typeParam R - Result.
 * @param write - Performs the write with `get` and `set` for the running store.
 * @returns The descriptor.
 */
export function atomAction<A extends unknown[], R>(
  write: (context: { get: AtomGetter; set: AtomSetter }, ...args: A) => R,
): AtomAction<A, R> {
  return Object.freeze({ kind: 'action', write });
}

/** Values of atom descriptors for one owner. */
export interface AtomStore {
  /**
   * The signal holding this store's instance of an atom; the same signal on every call.
   * @typeParam T - Value.
   * @param atom - Writable atom.
   * @returns A writable signal.
   */
  bind<T>(atom: Atom<T>): WritableSignal<T>;
  /**
   * The signal holding this store's instance of a derived atom; the same signal on every call.
   * @typeParam T - Value.
   * @param atom - Derived atom.
   * @returns A read-only signal.
   */
  bind<T>(atom: DerivedAtom<T>): ReadonlySignal<T>;
  /**
   * Run an action against this store inside one batch.
   * @typeParam A - Arguments.
   * @typeParam R - Result.
   * @param action - Action to run.
   * @param args - Arguments passed to the action.
   * @returns The action result.
   */
  run<A extends unknown[], R>(action: AtomAction<A, R>, ...args: A): R;
}

/**
 * Create an atom store. Instances are ordinary signals on the shared graph; the store adds
 * no scheduler.
 * @param options - `scope`: release every instance when it is disposed.
 * @returns The store.
 */
export function createAtomStore(options: { scope?: ReactiveScope } = {}): AtomStore {
  const nodes = new Map<object, ReadonlySignal<unknown>>();
  let open = true;
  options.scope?.onDispose(() => {
    open = false;
    nodes.clear();
  });
  const get: AtomGetter = (descriptor) => bind(descriptor)() as never;
  function bind(descriptor: Atom<unknown> | DerivedAtom<unknown>): ReadonlySignal<unknown> {
    if (!open) throw new Error('Atom store has been disposed');
    let node = nodes.get(descriptor);
    if (!node) {
      node =
        descriptor.kind === 'atom'
          ? signal(descriptor.initial)
          : computed(() => descriptor.read(get));
      nodes.set(descriptor, node);
    }
    return node;
  }
  return {
    bind: bind as AtomStore['bind'],
    run: (action, ...args) =>
      batch(() =>
        action.write(
          {
            get,
            set: (descriptor, value) =>
              (bind(descriptor) as WritableSignal<never>).set(value as never),
          },
          ...args,
        ),
      ),
  };
}
