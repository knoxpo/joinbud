import {
  batch,
  computed,
  type ReadonlySignal,
  signal,
  type WritableSignal,
} from '@joinbud/signals';
import type { EditOptions, FormIssue, FormNode, FormStatus } from './contracts.js';
import type { RuntimeShape, Shape } from './shapes.js';

interface Child {
  key: string;
  node: State;
}
export interface Saved {
  id: string;
  value: unknown;
  children: { key: string; tree: Saved }[];
  dirty: boolean;
  touched: boolean;
  disabled: boolean;
  readonly: boolean;
  hidden: boolean;
}
export interface Context {
  prefix: string;
  sequence: number;
  count: number;
  maxNodes: number;
  maxDepth: number;
  attachRules(node: State): void;
  edit(): void;
  blur(): void;
}
export interface State {
  ctx: Context;
  shape: RuntimeShape;
  parent?: State;
  depth: number;
  alive: boolean;
  api: FormNode<unknown>;
  children: WritableSignal<readonly Child[]>;
  base: WritableSignal<Saved>;
  scalar: WritableSignal<unknown>;
  stops: Set<() => void>;
  /** Unguarded derived signals for the model's own reads. The public `api` hands out
   * guarded views of them, built when first asked for. */
  value: ReadonlySignal<unknown>;
  status: ReadonlySignal<FormStatus>;
  dirty: ReadonlySignal<boolean>;
  /** Own dirty and touched bits. */
  bits: WritableSignal<number>;
  /** Own disabled, readonly and hidden bits. Kept apart from `bits` so that an edit, which
   * sets dirty, does not invalidate the inherited mask and every status that reads it. */
  mode: WritableSignal<number>;
  /** Own disabled, readonly and hidden bits combined with every ancestor's. */
  inherited: ReadonlySignal<number>;
  issues: WritableSignal<readonly FormIssue[]>;
  validation: WritableSignal<FormStatus>;
}

const empty = Object.freeze([]);
export const DIRTY = 1,
  TOUCHED = 2,
  DISABLED = 4,
  READONLY = 8,
  HIDDEN = 16;
const FLAG = {
  dirty: DIRTY,
  touched: TOUCHED,
  disabled: DISABLED,
  readonly: READONLY,
  hidden: HIDDEN,
};
function mark(n: State, flag: number, on: boolean) {
  const cell = flag & (DIRTY | TOUCHED) ? n.bits : n.mode;
  const bits = cell.peek();
  cell.set(on ? bits | flag : bits & ~flag);
}
export function live(n: State) {
  if (!n.alive) throw Error('FORM_NODE_DISPOSED');
}

export function locked<T>(n: State, s: ReadonlySignal<T>): ReadonlySignal<T> {
  const view = (() => {
    live(n);
    return s();
  }) as ReadonlySignal<T>;
  view.peek = () => {
    live(n);
    return s.peek();
  };
  view.subscribe = (listener, options) => {
    live(n);
    const release = s.subscribe(listener, options);
    const stop = () => {
      release();
      n.stops.delete(stop);
    };
    if (n.alive) n.stops.add(stop);
    else stop();
    return stop;
  };
  return view;
}

export function immutable(value: unknown, seen = new Set<object>()): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) throw Error('Cyclic form value');
  seen.add(value);
  try {
    if (Array.isArray(value)) return Object.freeze(value.map((v) => immutable(v, seen)));
    if (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
      return Object.freeze(
        Object.fromEntries(Object.entries(value).map(([k, v]) => [k, immutable(v, seen)])),
      );
    return value;
  } finally {
    seen.delete(value);
  }
}
function equal(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (
    !a ||
    !b ||
    typeof a !== 'object' ||
    typeof b !== 'object' ||
    Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)
  )
    return false;
  if (
    !Array.isArray(a) &&
    Object.getPrototypeOf(a) !== Object.prototype &&
    Object.getPrototypeOf(a) !== null
  )
    return false;
  const entries = Object.entries(a);
  return (
    entries.length === Object.keys(b).length &&
    entries.every(([k, v]) => Object.hasOwn(b, k) && equal(v, (b as Record<string, unknown>)[k]))
  );
}

type Part = [string, Shape<unknown>, unknown];
function parts(shape: RuntimeShape, value: unknown): Part[] {
  const object = value as Record<string, unknown>;
  switch (shape.kind) {
    case 'field':
      return [];
    case 'nullable':
      return value === null ? [] : [['', shape.item as Shape<unknown>, value]];
    case 'variant': {
      const kind = object?.[shape.discriminant as string];
      if (typeof kind !== 'string' || !Object.hasOwn(shape.members as object, kind))
        throw Error('Unknown form branch');
      return [[kind, (shape.members as Record<string, Shape<unknown>>)[kind], value]];
    }
    case 'tuple':
    case 'array': {
      if (!Array.isArray(value) || (shape.kind === 'tuple' && value.length !== shape.items?.length))
        throw Error('Invalid ordered form shape');
      return Array.from(value, (v, i) => [
        String(i),
        (shape.item ?? shape.items?.[i]) as Shape<unknown>,
        v,
      ]);
    }
    case 'record':
    case 'group': {
      if (!value || typeof value !== 'object' || Array.isArray(value))
        throw Error('Invalid named form shape');
      const keys = Object.keys(value);
      if (
        shape.members &&
        (keys.length !== Object.keys(shape.members).length ||
          keys.some((k) => !Object.hasOwn(shape.members as object, k)))
      )
        throw Error('Incomplete or unknown group fields');
      return (shape.members ? Object.keys(shape.members) : keys).map((k) => [
        k,
        (shape.item ?? shape.members?.[k]) as Shape<unknown>,
        object[k],
      ]);
    }
  }
}

function size(
  shape: RuntimeShape,
  value: unknown,
  depth: number,
  ctx: Context,
  budget = { count: 0 },
): number {
  if (depth > ctx.maxDepth || ++budget.count > ctx.maxNodes)
    throw Error('Form structure limit exceeded');
  for (const [, child, v] of parts(shape, value)) size(child, v, depth + 1, ctx, budget);
  return budget.count;
}
function subtree(n: State): number {
  return 1 + n.children.peek().reduce((sum, c) => sum + subtree(c.node), 0);
}
function capacity(n: State, shape: Shape<unknown>, value: unknown, delta: number, depth = n.depth) {
  if (n.ctx.count + size(shape, value, depth, n.ctx) - delta > n.ctx.maxNodes)
    throw Error('Form structure limit exceeded');
}
function assembled(n: State): unknown {
  const list = n.children();
  switch (n.shape.kind) {
    case 'field':
      return n.scalar();
    case 'group':
    case 'record':
      return Object.freeze(Object.fromEntries(list.map((c) => [c.key, c.node.value()])));
    case 'array':
    case 'tuple':
      return Object.freeze(list.map((c) => c.node.value()));
    case 'variant':
    case 'nullable':
      return list[0]?.node.api.value() ?? null;
  }
}

export function capture(n: State): Saved {
  return {
    id: n.api.id,
    value: n.value.peek(),
    children: n.children.peek().map(({ key, node }) => ({ key, tree: capture(node) })),
    dirty: (n.bits.peek() & DIRTY) !== 0,
    touched: (n.bits.peek() & TOUCHED) !== 0,
    disabled: (n.mode.peek() & DISABLED) !== 0,
    readonly: (n.mode.peek() & READONLY) !== 0,
    hidden: (n.mode.peek() & HIDDEN) !== 0,
  };
}
export function dispose(n: State) {
  if (!n.alive) return;
  n.alive = false;
  for (const stop of n.stops) stop();
  n.stops.clear();
  for (const child of n.children.peek()) dispose(child.node);
  n.ctx.count--;
}
function setChildren(n: State, children: Child[]) {
  if (n.shape.kind === 'array')
    children = children.map((c, i) => ({ key: String(i), node: c.node }));
  n.children.set(Object.freeze(children));
}
// A user-defined rule dependency can throw while a new subtree is constructed. Prepare
// every new node and subscription before mutating retained siblings or disposing old rows.
interface Changes {
  create(parent: State, shape: RuntimeShape, value: unknown, saved?: Saved): State;
  steps: (() => void)[];
}
function changeTree(plan: (changes: Changes) => void) {
  const fresh: State[] = [];
  const steps: (() => void)[] = [];
  try {
    plan({
      steps,
      create(parent, shape, value, saved) {
        return allocate(parent.ctx, shape, value, parent, saved, fresh);
      },
    });
  } catch (error) {
    for (const node of fresh.reverse()) dispose(node);
    throw error;
  }
  for (const step of steps) step();
}
function update(n: State, value: unknown, changes: Changes) {
  if (n.shape.kind === 'field') {
    changes.steps.push(() => n.scalar.set(value));
    return;
  }
  const old = new Map(n.children.peek().map((c) => [c.key, c.node]));
  const next: Child[] = [];
  for (const [key, shape, v] of parts(n.shape, value)) {
    const kept = old.get(key);
    if (kept && n.shape.kind !== 'array' && kept.shape === shape) {
      old.delete(key);
      if (!equal(kept.value.peek(), v)) update(kept, v, changes);
      next.push({ key, node: kept });
    } else next.push({ key, node: changes.create(n, shape, v) });
  }
  changes.steps.push(() => {
    for (const removed of old.values()) dispose(removed);
    setChildren(n, next);
  });
}
function savedState(n: State, saved: Saved, reset: boolean, changes: Changes) {
  const old = new Map(n.children.peek().map((c) => [c.node.api.id, c.node]));
  const next = parts(n.shape, saved.value).map(([key, shape, v], index) => {
    const tree = saved.children[index].tree;
    const existing = old.get(tree.id);
    const child = existing?.shape === shape ? existing : changes.create(n, shape, v, tree);
    if (child === existing) old.delete(tree.id);
    savedState(child, tree, reset, changes);
    return { key, node: child };
  });
  changes.steps.push(() => {
    for (const removed of old.values()) dispose(removed);
    setChildren(n, next);
    n.scalar.set(saved.value);
    let bits = 0;
    for (const key of ['dirty', 'touched', 'disabled', 'readonly', 'hidden'] as const)
      if (!(reset && (key === 'dirty' || key === 'touched')) && saved[key]) bits |= FLAG[key];
    n.bits.set(bits & (DIRTY | TOUCHED));
    n.mode.set(bits & ~(DIRTY | TOUCHED));
    n.issues.set(empty);
    if (reset) n.base.set(saved);
  });
}
function accept(n: State) {
  for (const c of n.children.peek()) accept(c.node);
  mark(n, DIRTY, false);
  n.base.set(capture(n));
}
function acceptBranch(n: State) {
  accept(n);
  for (let child = n; child.parent; child = child.parent) {
    const parent = child.parent,
      base = parent.base.peek();
    const index = base.children.findIndex((entry) => entry.tree.id === child.api.id);
    if (index < 0) break;
    const children = [...base.children];
    children[index] = { ...children[index], tree: child.base.peek() };
    let value: unknown;
    switch (parent.shape.kind) {
      case 'group':
      case 'record':
        value = Object.freeze(Object.fromEntries(children.map((c) => [c.key, c.tree.value])));
        break;
      case 'tuple':
      case 'array':
        value = Object.freeze(children.map((c) => c.tree.value));
        break;
      default:
        value = children[0]?.tree.value ?? null;
    }
    parent.base.set({ ...base, value, children });
  }
}

function patched(n: State, input: unknown): unknown {
  if (n.shape.kind !== 'group') return input;
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw Error('Group patch requires named fields');
  const children = new Map(n.children.peek().map((c) => [c.key, c.node]));
  const updates = Object.entries(input).map(([key, v]) => {
    const child = children.get(key);
    if (!child) throw Error(`Unknown group field: ${key}`);
    return [key, patched(child, v)];
  });
  return { ...(n.value.peek() as object), ...Object.fromEntries(updates) };
}

function edit(n: State, options: EditOptions | undefined, fn: () => void) {
  live(n);
  batch(() => {
    fn();
    if (options?.source === 'user') mark(n, DIRTY, true);
    n.ctx.edit();
  });
}

export function make(
  ctx: Context,
  shape: RuntimeShape,
  value: unknown,
  parent?: State,
  saved?: Saved,
): State {
  const fresh: State[] = [];
  try {
    return allocate(ctx, shape, value, parent, saved, fresh);
  } catch (error) {
    for (const node of fresh.reverse()) dispose(node);
    throw error;
  }
}
function allocate(
  ctx: Context,
  shape: RuntimeShape,
  value: unknown,
  parent: State | undefined,
  saved: Saved | undefined,
  fresh: State[],
): State {
  const depth = parent ? parent.depth + 1 : 0;
  if (!parent) size(shape, value, depth, ctx);
  ctx.count++;
  const id = saved?.id ?? `${ctx.prefix}-${++ctx.sequence}`;
  const bits = signal(0);
  const mode = signal(0);
  const inherited = computed(() => mode() | (parent ? parent.inherited() : 0));
  const n: State = {
    ctx,
    shape,
    parent,
    depth,
    alive: true,
    api: {} as FormNode<unknown>,
    children: signal<readonly Child[]>(empty),
    scalar: signal(value),
    base: signal({} as Saved),
    stops: new Set(),
    value: undefined as never,
    status: undefined as never,
    dirty: undefined as never,
    bits,
    mode,
    inherited,
    issues: signal<readonly FormIssue[]>(empty),
    validation: signal<FormStatus>('valid'),
  };
  fresh.push(n);
  const children = parts(shape, value).map(([key, s, v], i) => ({
    key,
    node: allocate(ctx, s, v, n, saved?.children[i].tree, fresh),
  }));
  n.children.set(children);
  const view = <T>(read: () => T) => locked(n, computed(read));
  // Most controls are never asked for most of these. Each is built on first access and
  // then keeps one identity, as an eagerly created signal would.
  const lazily = <T>(read: () => T) => {
    let made: ReadonlySignal<T> | undefined;
    return () => {
      made ??= view(read);
      return made;
    };
  };
  const expose = (key: string, get: () => unknown) =>
    Object.defineProperty(n.api, key, { get, enumerable: true });
  const guarded = <T>(raw: ReadonlySignal<T>) => {
    let made: ReadonlySignal<T> | undefined;
    return () => {
      made ??= locked(n, raw);
      return made;
    };
  };
  n.value = computed(() => assembled(n));
  n.dirty = computed(() => (bits() & DIRTY) !== 0 || n.children().some((c) => c.node.dirty()));
  const status = computed<FormStatus>(() => {
    if (inherited() & DISABLED) return 'disabled';
    const statuses = n.children().map((c) => c.node.status());
    if (
      statuses.length &&
      statuses.every((s) => s === 'disabled') &&
      n.validation() === 'valid' &&
      !n.issues().length
    )
      return 'disabled';
    statuses.push(n.validation());
    if (statuses.includes('pending')) return 'pending';
    if (n.issues().length || statuses.includes('invalid')) return 'invalid';
    return statuses.includes('unvalidated') ? 'unvalidated' : 'valid';
  });
  n.status = status;
  const valueView = guarded(n.value),
    dirtyView = guarded(n.dirty),
    statusView = guarded(status),
    errorsView = guarded(n.issues);
  const initialValue = lazily(() => n.base().value);
  const touched = lazily(
    () => (bits() & TOUCHED) !== 0 || n.children().some((c) => c.node.api.touched()),
  );
  const modified = lazily(
    () =>
      !equal(n.value(), n.base().value) ||
      n
        .children()
        .some((c, i) => c.node.api.id !== n.base().children[i]?.tree.id || c.node.api.modified()),
  );
  const disabled = lazily(() => (inherited() & DISABLED) !== 0);
  const readonly = lazily(() => (inherited() & READONLY) !== 0);
  const hidden = lazily(() => (inherited() & HIDDEN) !== 0);
  const valid = lazily(() => status() === 'valid');
  const invalid = lazily(() => status() === 'invalid');
  const pending = lazily(() => status() === 'pending');
  n.api = {
    id,
    isDisposed: () => !n.alive,
    get value() {
      return valueView();
    },
    get initialValue() {
      return initialValue();
    },
    get dirty() {
      return dirtyView();
    },
    get touched() {
      return touched();
    },
    get modified() {
      return modified();
    },
    get disabled() {
      return disabled();
    },
    get readonly() {
      return readonly();
    },
    get hidden() {
      return hidden();
    },
    get status() {
      return statusView();
    },
    get valid() {
      return valid();
    },
    get invalid() {
      return invalid();
    },
    get pending() {
      return pending();
    },
    get errors() {
      return errorsView();
    },
    setValue(input, options) {
      live(n);
      const next = immutable(input);
      if (shape.kind !== 'array' && equal(n.value.peek(), next)) return;
      capacity(n, shape, next, subtree(n));
      edit(n, options, () => changeTree((changes) => update(n, next, changes)));
    },
    markTouched(touched = true) {
      live(n);
      mark(n, TOUCHED, touched);
      if (touched) ctx.blur();
    },
    markDirty(dirty = true) {
      live(n);
      mark(n, DIRTY, dirty);
    },
    setDisabled(v) {
      live(n);
      if (((mode.peek() & DISABLED) !== 0) !== v) edit(n, undefined, () => mark(n, DISABLED, v));
    },
    setReadonly(v) {
      live(n);
      mark(n, READONLY, v);
    },
    setHidden(v) {
      live(n);
      mark(n, HIDDEN, v);
    },
    reset() {
      live(n);
      const base = n.base.peek();
      capacity(n, shape, base.value, subtree(n));
      edit(n, undefined, () => changeTree((changes) => savedState(n, base, true, changes)));
    },
    commitBaseline() {
      live(n);
      batch(() => acceptBranch(n));
    },
  };
  if (shape.kind === 'group' || shape.kind === 'record') {
    const mapping = lazily(() =>
      Object.freeze(Object.fromEntries(n.children().map((c) => [c.key, c.node.api]))),
    );
    if (shape.kind === 'group') {
      Object.defineProperty(n.api, 'fields', { get: () => mapping()() });
      Object.assign(n.api, {
        patchValue(patch: Record<string, unknown>, opts?: EditOptions) {
          live(n);
          n.api.setValue(patched(n, patch), opts);
        },
      });
    } else {
      expose('controls', mapping);
      Object.assign(n.api, {
        put(key: string, v: unknown, opts?: EditOptions) {
          live(n);
          n.api.setValue({ ...(n.value.peek() as object), [key]: v }, opts);
          return mapping().peek()[key];
        },
        remove(key: string, opts?: EditOptions) {
          live(n);
          const copy = { ...(n.value.peek() as Record<string, unknown>) };
          if (!Object.hasOwn(copy, key)) throw Error('Unknown record key');
          delete copy[key];
          n.api.setValue(copy, opts);
        },
      });
    }
  } else if (shape.kind === 'array' || shape.kind === 'tuple') {
    expose(
      'controls',
      lazily(() => Object.freeze(n.children().map((c) => c.node.api))),
    );
    if (shape.kind === 'array') arrayMethods(n);
  } else if (shape.kind === 'nullable' || shape.kind === 'variant')
    expose(
      'branch',
      lazily(() => n.children()[0]?.node.api ?? null),
    );
  n.base.set(capture(n));
  if ((import.meta as { env?: { JOINBUD_INSPECT?: boolean } }).env?.JOINBUD_INSPECT === true) {
    Object.defineProperty(n.api, Symbol.for('joinbud.inspect.v1'), {
      value: () => ({
        kind: 'form',
        id: n.api.id,
        status: n.alive ? status.peek() : 'disposed',
        dirty: n.alive && n.dirty.peek(),
      }),
    });
  }
  ctx.attachRules(n);
  return n;
}

function arrayMethods(n: State) {
  function existing(i: number) {
    live(n);
    if (!Number.isSafeInteger(i) || i < 0 || i >= n.children.peek().length)
      throw Error('Invalid form array position');
    return n.children.peek()[i];
  }
  function insert(i: number, v: unknown, opts?: EditOptions, replace = false) {
    live(n);
    const list = [...n.children.peek()];
    if (!Number.isSafeInteger(i) || i < 0 || i > list.length)
      throw Error('Invalid insertion position');
    const old = replace ? existing(i) : undefined;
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
  function removeAt(i: number, opts?: EditOptions) {
    const old = existing(i);
    edit(n, opts, () => {
      dispose(old.node);
      setChildren(
        n,
        n.children.peek().filter((c) => c !== old),
      );
    });
  }
  function reorder(a: number, b: number, swap: boolean, opts?: EditOptions) {
    const first = existing(a),
      second = existing(b);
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
  Object.assign(n.api, {
    at: (i: number) => existing(i).node.api,
    insert,
    append: (v: unknown, opts?: EditOptions) => insert(n.children.peek().length, v, opts),
    prepend: (v: unknown, opts?: EditOptions) => insert(0, v, opts),
    removeAt,
    remove: (id: string, opts?: EditOptions) =>
      removeAt(
        n.children.peek().findIndex((c) => c.node.api.id === id),
        opts,
      ),
    replaceAt: (i: number, v: unknown, opts?: EditOptions) => insert(i, v, opts, true),
    move: (a: number, b: number, opts?: EditOptions) => reorder(a, b, false, opts),
    swap: (a: number, b: number, opts?: EditOptions) => reorder(a, b, true, opts),
    clear: (opts?: EditOptions) => n.api.setValue([], opts),
    replaceAll: n.api.setValue,
    reconcile,
  });
}

function portable(value: unknown, seen = new Set<object>()): void {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value))
  )
    return;
  if (
    typeof value !== 'object' ||
    (!Array.isArray(value) &&
      Object.getPrototypeOf(value) !== Object.prototype &&
      Object.getPrototypeOf(value) !== null)
  )
    throw Error('Form snapshot requires plain serializable values');
  if (seen.has(value)) throw Error('Cyclic form snapshot');
  seen.add(value);
  for (const v of Object.values(value)) portable(v, seen);
  seen.delete(value);
}

export function validateSaved(shape: RuntimeShape, data: unknown, ctx: Context): Saved {
  if (!data || typeof data !== 'object' || !Object.hasOwn(data, 'value'))
    throw Error('Invalid form snapshot');
  const saved = data as Saved;
  size(shape, saved.value, 0, ctx);
  portable(saved.value);
  const ids = new Set<string>();
  function inspect(s: RuntimeShape, tree: Saved, value: unknown) {
    if (s.sensitive) throw Error('Sensitive form fields cannot be snapshotted');
    if (
      typeof tree?.id !== 'string' ||
      !tree.id ||
      ids.has(tree.id) ||
      !equal(tree.value, value) ||
      !Array.isArray(tree.children) ||
      !['dirty', 'touched', 'hidden', 'readonly', 'disabled'].every(
        (k) => typeof tree[k as keyof Saved] === 'boolean',
      )
    )
      throw Error('Invalid form snapshot node');
    ids.add(tree.id);
    const specs = parts(s, value);
    if (specs.length !== tree.children.length) throw Error('Invalid snapshot topology');
    for (const [i, [key, child, v]] of specs.entries()) {
      const captured = tree.children[i];
      if (captured?.key !== key) throw Error('Invalid snapshot key');
      inspect(child, captured.tree, v);
    }
  }
  inspect(shape, saved, saved.value);
  return immutable(saved) as Saved;
}

export function restoreTree(root: State, current: Saved, baseline: Saved) {
  if (root.api.id !== current.id || baseline.id !== current.id)
    throw Error('Snapshot belongs to a different logical form');
  // Baselines are assigned by id. Each snapshot is validated on its own, so check here
  // that a baseline id never lands on a current node of a different shape.
  const shapes = new Map<string, RuntimeShape>();
  const bases = new Map<string, Saved>();
  function each(shape: RuntimeShape, saved: Saved, visit: (s: RuntimeShape, t: Saved) => void) {
    visit(shape, saved);
    parts(shape, saved.value).forEach(([, child], i) => {
      each(child as RuntimeShape, saved.children[i].tree, visit);
    });
  }
  each(root.shape, current, (shape, saved) => shapes.set(saved.id, shape));
  each(root.shape, baseline, (shape, saved) => {
    if ((shapes.get(saved.id) ?? shape) !== shape)
      throw Error('Snapshot baseline does not match the form structure');
    bases.set(saved.id, saved);
  });
  batch(() => {
    changeTree((changes) => savedState(root, current, false, changes));
    function apply(n: State) {
      n.base.set(bases.get(n.api.id) ?? capture(n));
      for (const c of n.children.peek()) apply(c.node);
    }
    apply(root);
    root.ctx.edit();
  });
}
