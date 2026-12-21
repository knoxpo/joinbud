import { writableFrom } from './derive.js';
import { computed, type ReadonlySignal, signal, type WritableSignal } from './graph.js';

type Leaf = ((...args: never[]) => unknown) | Date | RegExp | Map<unknown, unknown> | Set<unknown>;

/**
 * Property paths into a plain object or array model.
 * @typeParam T - Model.
 */
export type Path<T> = T extends Leaf
  ? never
  : T extends readonly (infer E)[]
    ? [number] | [number, ...Path<E>]
    : T extends object
      ? { [K in keyof T]-?: [K] | [K, ...Path<NonNullable<T[K]>>] }[keyof T]
      : never;

/**
 * The type found at a path.
 * @typeParam T - Model.
 * @typeParam P - Path into the model.
 */
export type At<T, P> = P extends [infer K, ...infer Rest]
  ? K extends keyof T
    ? Rest extends []
      ? T[K]
      : At<NonNullable<T[K]>, Rest>
    : never
  : T;

/**
 * A structured value with reactive references to its fields.
 * @typeParam T - Plain object model.
 */
export interface Store<T extends object> {
  /** Tracked read of the whole value. Keeps its identity until a visible change. */
  readonly snapshot: ReadonlySignal<Readonly<T>>;
  /**
   * A reactive reference to one field. The same path returns the same handle.
   * A read through a missing parent is `undefined`; a write through one throws.
   * @typeParam P - Path to the field.
   * @param path - Property keys from the root to the field.
   * @returns A writable signal of the field.
   */
  field<P extends Path<T>>(...path: P): WritableSignal<At<T, P>>;
  /**
   * Replace changed top-level properties as one change. No deep merge.
   * @param changes - Top-level properties to set.
   */
  patch(changes: Partial<T>): void;
  /**
   * Replace the whole value.
   * @param next - New value.
   */
  replace(next: T): void;
}

type Container = Record<PropertyKey, unknown>;

function plain(value: unknown): value is Container {
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null || Array.isArray(value);
}

function read(root: unknown, path: readonly PropertyKey[]): unknown {
  let value = root;
  for (const key of path) {
    if (value === null || value === undefined) return undefined;
    value = (value as Container)[key];
  }
  return value;
}

// Copy-on-write: clones each container on the path and shares every sibling.
function write(root: unknown, path: readonly PropertyKey[], at: number, next: unknown): unknown {
  if (at === path.length) return next;
  if (!plain(root))
    throw new TypeError(
      `Cannot set ${path.map(String).join('.')}: no plain container at depth ${at}`,
    );
  const key = path[at] as PropertyKey;
  const child = write(root[key], path, at + 1, next);
  if (Object.is(root[key], child) && Object.hasOwn(root, key)) return root;
  const copy = (Array.isArray(root) ? [...root] : { ...root }) as Container;
  copy[key] = child;
  return copy;
}

/**
 * Create a structured store. The input and every returned snapshot are treated as immutable:
 * writes copy the containers on the written path and share the rest.
 * @typeParam T - Plain object model.
 * @param initial - First value; never mutated.
 * @returns The store.
 */
export function store<T extends object>(initial: T): Store<T> {
  if (!plain(initial) || Array.isArray(initial))
    throw new TypeError('A store requires a plain object model');
  const root = signal<T>(initial);
  const fields = new Map<string, WritableSignal<unknown>>();
  return {
    snapshot: root.asReadonly(),
    field(...path: PropertyKey[]) {
      const id = path.map((key) => `${typeof key}:${String(key)}`).join('\u0000');
      let handle = fields.get(id);
      if (!handle) {
        // ponytail: every live field revalidates (one path walk) after any store write; only a
        // changed field notifies. A node per path segment would skip the walk; add it when a
        // profile of a many-thousand-field store shows this cost.
        const value = computed(() => read(root(), path));
        handle = writableFrom(value, (next) => root.set(write(root.peek(), path, 0, next) as T));
        fields.set(id, handle);
      }
      return handle as never;
    },
    patch(changes) {
      const previous = root.peek() as Container;
      const keys = Reflect.ownKeys(changes).filter(
        (key) => !Object.is(previous[key], (changes as Container)[key]),
      );
      if (keys.length) root.set({ ...previous, ...changes } as T);
    },
    replace(next) {
      if (!plain(next) || Array.isArray(next))
        throw new TypeError('A store requires a plain object model');
      root.set(next);
    },
  };
}
