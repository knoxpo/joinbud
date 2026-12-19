import {
  batch,
  computed,
  type ReadonlySignal,
  signal,
  type WritableSignal,
} from '@joinbud/signals';
import type { EditOptions, FieldDraft, FormIssue, FormNode, FormStatus } from './contracts.js';
import type { RuntimeShape, Shape } from './shapes.js';

interface Child {
  key: string;
  node: State;
}
interface DraftEditor {
  message?: string;
  onReset(): void;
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
  drafts?: Map<State, Set<DraftEditor>>;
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
  /** Live subscriptions to guarded views, released on disposal. Created on first use. */
  stops: Set<() => void> | undefined;
  /** Unguarded derived signals for the model's own reads. The public `api` hands out
   * guarded views of them, built when first asked for. */
  value: ReadonlySignal<unknown>;
  /** Built on first use through `statusOf` and `dirtyOf`: most nodes are never asked. */
  status: ReadonlySignal<FormStatus> | undefined;
  dirty: ReadonlySignal<boolean> | undefined;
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

declare const process: { env: { NODE_ENV?: string } };
// Value snapshots, child lists and control maps must not be mutated by callers. Outside
// production they are frozen so that a mutation throws. A production build skips it: freezing
// a 1,000-row array costs more than rebuilding it, and a frozen array is slower to read.
let production = false;
try {
  // Bundlers replace this expression; where `process` does not exist the read throws.
  production = process.env.NODE_ENV === 'production';
} catch {}
const sealed: <T>(value: T) => Readonly<T> = production ? (value) => value : Object.freeze;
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
// A field has no children and a container has no scalar. Those nodes share one constant
// signal each instead of owning one that never changes.
const NO_CHILDREN = signal<readonly Child[]>(empty);
const NO_SCALAR = signal<unknown>(undefined);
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
      n.stops?.delete(stop);
    };
    if (n.alive) {
      n.stops ??= new Set();
      n.stops.add(stop);
    } else stop();
    return stop;
  };
  return view;
}

export function immutable(value: unknown, seen = new Set<object>()): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) throw Error('Cyclic form value');
  seen.add(value);
  try {
    if (Array.isArray(value)) return sealed(value.map((v) => immutable(v, seen)));
    if (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
      return sealed(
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
      return sealed(Object.fromEntries(list.map((c) => [c.key, c.node.value()])));
    case 'array':
    case 'tuple':
      return sealed(list.map((c) => c.node.value()));
    case 'variant':
    case 'nullable':
      return list[0]?.node.api.value() ?? null;
  }
}

// `fresh` is for a node whose children were allocated a moment ago: each child's baseline is
// already its own capture, so reuse it instead of copying the subtree once per ancestor.
export function capture(n: State, fresh = false): Saved {
  return {
    id: n.api.id,
    value: n.value.peek(),
    children: n.children
      .peek()
      .map(({ key, node }) => ({ key, tree: fresh ? node.base.peek() : capture(node) })),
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
  n.ctx.drafts?.delete(n);
  if (n.stops) {
    for (const stop of n.stops) stop();
    n.stops.clear();
  }
  for (const child of n.children.peek()) dispose(child.node);
  n.ctx.count--;
}
function setChildren(n: State, children: Child[]) {
  if (n.shape.kind === 'field') return;
  if (n.shape.kind === 'array')
    children = children.map((c, i) => ({ key: String(i), node: c.node }));
  n.children.set(sealed(children));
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
function update(n: State, value: unknown, changes: Changes, resetEditors = true) {
  if (n.shape.kind === 'field') {
    changes.steps.push(() => {
      if (resetEditors) resetDrafts(n);
      n.scalar.set(value);
    });
    return;
  }
  const old = new Map(n.children.peek().map((c) => [c.key, c.node]));
  const next: Child[] = [];
  for (const [key, shape, v] of parts(n.shape, value)) {
    const kept = old.get(key);
    if (kept && n.shape.kind !== 'array' && kept.shape === shape) {
      old.delete(key);
      if (!equal(kept.value.peek(), v)) update(kept, v, changes, resetEditors);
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
    if (n.shape.kind === 'field') n.scalar.set(saved.value);
    resetDrafts(n);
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
        value = sealed(Object.fromEntries(children.map((c) => [c.key, c.tree.value])));
        break;
      case 'tuple':
      case 'array':
        value = sealed(children.map((c) => c.tree.value));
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
    children: shape.kind === 'field' ? NO_CHILDREN : signal<readonly Child[]>(empty),
    scalar: shape.kind === 'field' ? signal(value) : NO_SCALAR,
    base: signal({} as Saved),
    stops: undefined,
    value: undefined as never,
    status: undefined,
    dirty: undefined,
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
  if (children.length) n.children.set(children);
  n.value = computed(() => assembled(n));
  n.api = new API[shape.kind](n, id) as unknown as FormNode<unknown>;
  n.base.set(capture(n, true));
  if ((import.meta as { env?: { JOINBUD_INSPECT?: boolean } }).env?.JOINBUD_INSPECT === true) {
    Object.defineProperty(n.api, Symbol.for('joinbud.inspect.v1'), {
      value: () => ({
        kind: 'form',
        id: n.api.id,
        status: n.alive ? statusOf(n).peek() : 'disposed',
        dirty: n.alive && dirtyOf(n).peek(),
      }),
    });
  }
  ctx.attachRules(n);
  return n;
}

function dirtyOf(n: State): ReadonlySignal<boolean> {
  n.dirty ??= computed(
    () => (n.bits() & DIRTY) !== 0 || n.children().some((c) => dirtyOf(c.node)()),
  );
  return n.dirty;
}
function statusOf(n: State): ReadonlySignal<FormStatus> {
  n.status ??= computed(() => deriveStatus(n));
  return n.status;
}
function deriveStatus(n: State): FormStatus {
  if (n.inherited() & DISABLED) return 'disabled';
  const statuses = n.children().map((c) => statusOf(c.node)());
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
}

// The signals a control can hand out. `value`, `dirty`, `status` and `errors` already exist
// on the node; the rest are derived the first time a caller asks.
type Source<T = unknown> = (n: State) => ReadonlySignal<T>;
const SIGNALS = {
  value: (n) => n.value,
  dirty: dirtyOf,
  status: statusOf,
  errors: (n) => n.issues,
  initialValue: (n) => computed(() => n.base().value),
  touched: (n) =>
    computed(() => (n.bits() & TOUCHED) !== 0 || n.children().some((c) => c.node.api.touched())),
  modified: (n) =>
    computed(
      () =>
        !equal(n.value(), n.base().value) ||
        n
          .children()
          .some((c, i) => c.node.api.id !== n.base().children[i]?.tree.id || c.node.api.modified()),
    ),
  disabled: (n) => computed(() => (n.inherited() & DISABLED) !== 0),
  readonly: (n) => computed(() => (n.inherited() & READONLY) !== 0),
  hidden: (n) => computed(() => (n.inherited() & HIDDEN) !== 0),
  valid: (n) => computed(() => statusOf(n)() === 'valid'),
  invalid: (n) => computed(() => statusOf(n)() === 'invalid'),
  pending: (n) => computed(() => statusOf(n)() === 'pending'),
  named: (n) =>
    computed(() => sealed(Object.fromEntries(n.children().map((c) => [c.key, c.node.api])))),
  ordered: (n) => computed(() => sealed(n.children().map((c) => c.node.api))),
  branch: (n) => computed(() => n.children()[0]?.node.api ?? null),
  binding: (n) =>
    computed<FieldState>(
      () => {
        const inherited = n.inherited();
        return {
          value: n.value(),
          disabled: (inherited & DISABLED) !== 0,
          readonly: (inherited & READONLY) !== 0,
          hidden: (inherited & HIDDEN) !== 0,
          issues: n.issues(),
          invalid: statusOf(n)() === 'invalid',
        };
      },
      {
        equal: (a, b) =>
          Object.is(a.value, b.value) &&
          a.disabled === b.disabled &&
          a.readonly === b.readonly &&
          a.hidden === b.hidden &&
          a.issues === b.issues &&
          a.invalid === b.invalid,
      },
    ),
} satisfies Record<string, Source>;

/** Everything a bound control renders from, as one snapshot behind one subscription. */
export interface FieldState {
  value: unknown;
  disabled: boolean;
  readonly: boolean;
  hidden: boolean;
  issues: readonly FormIssue[];
  invalid: boolean;
}
/** Key under which a control exposes its {@link FieldState} signal to the React binding. */
export const BINDING = Symbol('joinbud.form.binding');
export const REGISTER_DRAFT = Symbol('joinbud.form.register-draft');

function resetDrafts(n: State) {
  const editors = n.ctx.drafts?.get(n);
  if (!editors) return false;
  let changed = false;
  for (const editor of editors) {
    if (editor.message !== undefined) changed = true;
    editor.message = undefined;
    queueMicrotask(() => {
      if (n.alive && editors.has(editor)) editor.onReset();
    });
  }
  return changed;
}

// Symbol keys keep the node and its view cache out of enumeration and serialization.
const NODE = Symbol('joinbud.form.node');
const VIEWS = Symbol('joinbud.form.views');

// One control. Methods live on the prototype and reach the node through `this`, so a control
// costs one object. Each signal is a guarded view built on first access; it then keeps one
// identity, as an eagerly created signal would.
class Control {
  readonly [NODE]: State;
  [VIEWS]: Partial<Record<keyof typeof SIGNALS, ReadonlySignal<unknown>>> | undefined = undefined;
  constructor(
    n: State,
    readonly id: string,
  ) {
    this[NODE] = n;
  }
  protected signal<K extends keyof typeof SIGNALS>(key: K): ReturnType<(typeof SIGNALS)[K]> {
    let views = this[VIEWS];
    if (!views) {
      views = {};
      this[VIEWS] = views;
    }
    let view = views[key];
    if (!view) {
      view = locked(this[NODE], SIGNALS[key](this[NODE]) as ReadonlySignal<unknown>);
      views[key] = view;
    }
    return view as ReturnType<(typeof SIGNALS)[K]>;
  }
  isDisposed() {
    return !this[NODE].alive;
  }
  get ui() {
    return this[NODE].shape.ui;
  }
  get value() {
    return this.signal('value');
  }
  get initialValue() {
    return this.signal('initialValue');
  }
  get dirty() {
    return this.signal('dirty');
  }
  get touched() {
    return this.signal('touched');
  }
  get modified() {
    return this.signal('modified');
  }
  get disabled() {
    return this.signal('disabled');
  }
  get readonly() {
    return this.signal('readonly');
  }
  get hidden() {
    return this.signal('hidden');
  }
  get status() {
    return this.signal('status');
  }
  get valid() {
    return this.signal('valid');
  }
  get invalid() {
    return this.signal('invalid');
  }
  get pending() {
    return this.signal('pending');
  }
  get errors() {
    return this.signal('errors');
  }
  get [BINDING]() {
    return this.signal('binding');
  }
  [REGISTER_DRAFT](onReset: () => void): FieldDraft {
    const n = this[NODE];
    live(n);
    n.ctx.drafts ??= new Map();
    const drafts = n.ctx.drafts;
    const existingEditors = drafts.get(n);
    const editors = existingEditors ?? new Set<DraftEditor>();
    if (!existingEditors) drafts.set(n, editors);
    const editor: DraftEditor = { onReset };
    editors.add(editor);
    return {
      setIssue(message) {
        if (!n.alive || !editors.has(editor) || editor.message === message) return;
        if (message !== undefined && n.inherited.peek() & (DISABLED | READONLY)) return;
        editor.message = message;
        batch(n.ctx.edit);
      },
      dispose() {
        if (!n.alive || !editors.delete(editor)) return;
        if (!editors.size) drafts.delete(n);
        if (editor.message !== undefined) batch(n.ctx.edit);
      },
    };
  }
  setValue(input: unknown, options?: EditOptions) {
    const n = this[NODE];
    live(n);
    const next = immutable(input);
    const resetEditors = options?.source !== 'user';
    if (n.shape.kind !== 'array' && equal(n.value.peek(), next)) {
      if (resetEditors && resetDrafts(n)) batch(n.ctx.edit);
      return;
    }
    capacity(n, n.shape, next, subtree(n));
    edit(n, options, () => changeTree((changes) => update(n, next, changes, resetEditors)));
  }
  markTouched(touched = true) {
    const n = this[NODE];
    live(n);
    mark(n, TOUCHED, touched);
    if (touched) n.ctx.blur();
  }
  markDirty(dirty = true) {
    live(this[NODE]);
    mark(this[NODE], DIRTY, dirty);
  }
  setDisabled(v: boolean) {
    const n = this[NODE];
    live(n);
    if (((n.mode.peek() & DISABLED) !== 0) !== v) edit(n, undefined, () => mark(n, DISABLED, v));
  }
  setReadonly(v: boolean) {
    live(this[NODE]);
    mark(this[NODE], READONLY, v);
  }
  setHidden(v: boolean) {
    live(this[NODE]);
    mark(this[NODE], HIDDEN, v);
  }
  reset() {
    const n = this[NODE];
    live(n);
    const base = n.base.peek();
    capacity(n, n.shape, base.value, subtree(n));
    edit(n, undefined, () => changeTree((changes) => savedState(n, base, true, changes)));
  }
  commitBaseline() {
    const n = this[NODE];
    live(n);
    batch(() => acceptBranch(n));
  }
}

class GroupControl extends Control {
  get fields() {
    return this.signal('named')();
  }
  patchValue(patch: Record<string, unknown>, opts?: EditOptions) {
    live(this[NODE]);
    this.setValue(patched(this[NODE], patch), opts);
  }
}

class RecordControl extends Control {
  get controls() {
    return this.signal('named');
  }
  put(key: string, v: unknown, opts?: EditOptions) {
    const n = this[NODE];
    live(n);
    this.setValue({ ...(n.value.peek() as object), [key]: v }, opts);
    return this.signal('named').peek()[key];
  }
  remove(key: string, opts?: EditOptions) {
    const n = this[NODE];
    live(n);
    const copy = { ...(n.value.peek() as Record<string, unknown>) };
    if (!Object.hasOwn(copy, key)) throw Error('Unknown record key');
    delete copy[key];
    this.setValue(copy, opts);
  }
}

class TupleControl extends Control {
  get controls() {
    return this.signal('ordered');
  }
}

class BranchControl extends Control {
  get branch() {
    return this.signal('branch');
  }
}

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

const API: Record<RuntimeShape['kind'], new (n: State, id: string) => Control> = {
  field: Control,
  group: GroupControl,
  record: RecordControl,
  tuple: TupleControl,
  array: ArrayControl,
  nullable: BranchControl,
  variant: BranchControl,
};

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
