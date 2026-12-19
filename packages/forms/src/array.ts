import type { EditOptions } from './contracts.js';
import type { Shape, ValueOf } from './shapes.js';
import {
  API,
  capacity,
  changeTree,
  dispose,
  edit,
  equal,
  immutable,
  live,
  make,
  NODE,
  type State,
  setChildren,
  subtree,
  TupleControl,
  update,
} from './tree.js';

function existing(n: State, i: number) {
  live(n);
  if (!Number.isSafeInteger(i) || i < 0 || i >= n.children.peek().length)
    throw Error('Invalid form array position');
  return n.children.peek()[i];
}
function insert(n: State, i: number, v: unknown, opts?: EditOptions, replace = false) {
  live(n);
  const list = [...n.children.peek()];
  if (!Number.isSafeInteger(i) || i < 0 || i > list.length)
    throw Error('Invalid insertion position');
  const old = replace ? existing(n, i) : undefined;
  const shape = n.shape.item as Shape<unknown>,
    value = immutable(v);
  capacity(n, shape, value, old ? subtree(old.node) : 0, n.depth + 1);
  const fresh = make(n.ctx, shape, value, n);
  edit(n, opts, () => {
    if (old) dispose(old.node);
    list.splice(i, replace ? 1 : 0, { key: String(i), node: fresh });
    setChildren(n, list);
  });
  return fresh.api;
}
function removeAt(n: State, i: number, opts?: EditOptions) {
  const old = existing(n, i);
  edit(n, opts, () => {
    dispose(old.node);
    setChildren(
      n,
      n.children.peek().filter((c) => c !== old),
    );
  });
}
function reorder(n: State, a: number, b: number, swap: boolean, opts?: EditOptions) {
  const first = existing(n, a),
    second = existing(n, b);
  if (a === b) return;
  const list = [...n.children.peek()];
  if (swap) {
    list[a] = second;
    list[b] = first;
  } else {
    list.splice(a, 1);
    list.splice(b, 0, first);
  }
  edit(n, opts, () => setChildren(n, list));
}
function reconcile(
  n: State,
  input: unknown[],
  opts: EditOptions & { key: (value: unknown) => string | number },
) {
  live(n);
  const values = immutable(input) as unknown[];
  capacity(n, n.shape, values, subtree(n));
  function keys(items: unknown[]) {
    const list = items.map((value) => opts.key(value));
    if (
      list.some(
        (k) =>
          !(typeof k === 'string' && k.length) && !(typeof k === 'number' && Number.isFinite(k)),
      ) ||
      new Set(list).size !== list.length
    )
      throw Error('Duplicate or missing reconcile key');
    return list;
  }
  const old = n.children.peek(),
    prior = keys(old.map((c) => c.node.value.peek())),
    next = keys(values);
  const byKey = new Map(prior.map((k, i) => [k, old[i].node]));
  edit(n, opts, () =>
    changeTree((changes) => {
      const children = next.map((k, i) => {
        const reused = byKey.get(k);
        byKey.delete(k);
        if (reused && !equal(reused.value.peek(), values[i])) update(reused, values[i], changes);
        return {
          key: String(i),
          node: reused ?? changes.create(n, n.shape.item as Shape<unknown>, values[i]),
        };
      });
      changes.steps.push(() => {
        for (const removed of byKey.values()) dispose(removed);
        setChildren(n, children);
      });
    }),
  );
}

class ArrayControl extends TupleControl {
  at(i: number) {
    return existing(this[NODE], i).node.api;
  }
  insert(i: number, v: unknown, opts?: EditOptions) {
    return insert(this[NODE], i, v, opts);
  }
  append(v: unknown, opts?: EditOptions) {
    return insert(this[NODE], this[NODE].children.peek().length, v, opts);
  }
  prepend(v: unknown, opts?: EditOptions) {
    return insert(this[NODE], 0, v, opts);
  }
  add(v: unknown, opts?: EditOptions) {
    return this.append(v, opts);
  }
  addFirst(v: unknown, opts?: EditOptions) {
    return this.prepend(v, opts);
  }
  addAt(i: number, v: unknown, opts?: EditOptions) {
    return this.insert(i, v, opts);
  }
  removeAt(i: number, opts?: EditOptions) {
    removeAt(this[NODE], i, opts);
  }
  removeFirst(opts?: EditOptions) {
    const n = this[NODE];
    live(n);
    if (n.children.peek().length) removeAt(n, 0, opts);
  }
  removeLast(opts?: EditOptions) {
    const n = this[NODE];
    live(n);
    const length = n.children.peek().length;
    if (length) removeAt(n, length - 1, opts);
  }
  remove(id: string, opts?: EditOptions) {
    const n = this[NODE];
    removeAt(
      n,
      n.children.peek().findIndex((c) => c.node.api.id === id),
      opts,
    );
  }
  replaceAt(i: number, v: unknown, opts?: EditOptions) {
    return insert(this[NODE], i, v, opts, true);
  }
  move(a: number, b: number, opts?: EditOptions) {
    reorder(this[NODE], a, b, false, opts);
  }
  reorder(from: number, to: number, opts?: EditOptions) {
    this.move(from, to, opts);
  }
  swap(a: number, b: number, opts?: EditOptions) {
    reorder(this[NODE], a, b, true, opts);
  }
  clear(opts?: EditOptions) {
    this.setValue([], opts);
  }
  replaceAll(v: unknown, opts?: EditOptions) {
    this.setValue(v, opts);
  }
  reconcile(input: unknown[], opts: EditOptions & { key: (value: unknown) => string | number }) {
    reconcile(this[NODE], input, opts);
  }
}

API.array = ArrayControl;

interface Items<S extends Shape<unknown>> extends Shape<ValueOf<S>[]> {
  readonly kind: 'array';
  readonly item: S;
}

/** Describe a dynamic ordered sequence, including an initially empty array.
 * @typeParam S - Shape used for every inserted element.
 * @param item - Recursive element descriptor.
 * @returns A descriptor for an ordered collection. */
export function array<S extends Shape<unknown>>(item: S): Items<S> {
  return Object.freeze({ kind: 'array', item });
}
