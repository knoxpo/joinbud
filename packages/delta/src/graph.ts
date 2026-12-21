// Delta reactive kernel. Sources push "maybe stale" marks; readers pull and validate by version.
// Every traversal that follows graph edges is iterative, so depth is not bounded by the stack.
// The one exception is inherent to lazy pull: the first read of a never-evaluated chain runs
// each derive callback inside the previous one.

/** Controls the first delivery of a subscription. */
export interface SubscribeOptions {
  /** Deliver the current value on subscribe. Defaults to false. */
  emitInitial?: boolean;
}

/**
 * Options shared by sources and derived values.
 * @typeParam T - Signal value.
 */
export interface SignalOptions<T> {
  /** Pure, synchronous comparison; equal values publish nothing. Defaults to `Object.is`. */
  equal?: (previous: T, next: T) => boolean;
}

/**
 * A tracked read with untracked and subscribed access.
 * @typeParam T - Signal value.
 */
export interface ReadonlySignal<T> {
  /** Read the value and record a dependency in the surrounding computation. */
  (): T;
  /** Read the value without recording a dependency. */
  peek(): T;
  /**
   * Observe changed values after the outermost batch.
   * @param listener - Receives each new value.
   * @param options - First-delivery policy.
   * @returns Idempotent unsubscribe.
   */
  subscribe(listener: (value: T) => void, options?: SubscribeOptions): () => void;
}

/**
 * A source value that can be replaced.
 * @typeParam T - Signal value.
 */
export interface WritableSignal<T> extends ReadonlySignal<T> {
  /**
   * Replace the value. Call as a method: `count.set(1)`.
   * @param value - New value.
   */
  set(value: T): void;
  /**
   * Replace the value with a function of the current one.
   * @param updater - Receives the current value and returns the next.
   */
  update(updater: (previous: T) => T): void;
  /** A view of this signal without the write methods; the same view on every call. */
  asReadonly(): ReadonlySignal<T>;
}

const RUNNING = 1;
// Queued (reaction) or reached by a mark since its last validation (computed).
const NOTIFIED = 2;
const OUTDATED = 4;
const ERROR = 8;
const INIT = 16;
// Subscribed to its dependencies: a reaction, or a computed with at least one subscriber.
const LIVE = 32;
// Node kinds, as flag bits: testing a bit is cheaper than `instanceof` in the walks below.
const COMPUTED = 64;
const REACTION = 128;
// A reaction that is a `subscribe` listener: queued directly, without an indirect call.
const LISTENER = 256;
// Set on the direct subscribers of a written source: one of their inputs has certainly
// changed, so validation recomputes without comparing versions link by link.
const DIRTY = 512;
// A listener that wants to know that something changed, not what: `observe`.
const SILENT = 2048;
// A computed whose first and last subscriber are reported to a watcher (collections).
const WATCHED = 1024;
// Everything a validation clears.
const STALE = NOTIFIED | OUTDATED | DIRTY;

type Equal<T> = ((previous: T, next: T) => boolean) | undefined;
type Dep = Source<unknown> | Computed<unknown>;
type Sub = Computed<unknown> | Reaction;

class Link {
  readonly dep: Dep;
  readonly sub: Sub;
  version: number;
  nextDep: Link | undefined;
  prevSub: Link | undefined = undefined;
  nextSub: Link | undefined = undefined;
  constructor(dep: Dep, sub: Sub, version: number, nextDep: Link | undefined) {
    this.dep = dep;
    this.sub = sub;
    this.version = version;
    this.nextDep = nextDep;
  }
}

// The three node classes declare their shared fields first and in the same order, so the
// walks below read `flags`, `version`, `subs` and `deps` at one offset whatever the kind.
class Source<T> {
  readonly flags = 0;
  version = 0;
  // Id of the last run that linked this node; a repeated read in that run is a no-op.
  stamp = 0;
  subs: Link | undefined = undefined;
  subsTail: Link | undefined = undefined;
  value: T;
  readonly equal: Equal<T>;
  constructor(value: T, equal: Equal<T>) {
    this.value = value;
    this.equal = equal;
  }
}

class Computed<T> {
  flags = COMPUTED;
  version = 0;
  stamp = 0;
  subs: Link | undefined = undefined;
  subsTail: Link | undefined = undefined;
  value: T | undefined = undefined;
  readonly equal: Equal<T>;
  deps: Link | undefined = undefined;
  depsTail: Link | undefined = undefined;
  // Global version at the last validation; lets an unobserved node skip checks when nothing
  // anywhere has changed.
  seen = -1;
  readonly fn: () => T;
  constructor(fn: () => T, equal: Equal<T>) {
    this.equal = equal;
    this.fn = fn;
  }
}

/** Internal observer: tracks reads and is told when one of them may have changed. */
export class Reaction {
  flags = LIVE | REACTION;
  // Unused by a reaction; present so its layout matches a computed's up to `depsTail`.
  protected version = 0;
  protected stamp = 0;
  protected subs = undefined;
  protected subsTail = undefined;
  /** Last delivered value, for reactions that deliver one. */
  protected last: unknown = undefined;
  protected equal: Equal<never> = undefined;
  deps: Link | undefined = undefined;
  depsTail: Link | undefined = undefined;
  readonly invalidate: (reaction: Reaction) => void;
  /** @param invalidate - Called during a write; must only queue work, never run user code. */
  constructor(invalidate: (reaction: Reaction) => void) {
    this.invalidate = invalidate;
  }

  /** Run `read`, replacing this reaction's dependencies with what it reads. */
  track<T>(read: () => T): T {
    const previous = context;
    const outer = run;
    context = this;
    run = ++runs;
    this.depsTail = undefined;
    this.flags &= ~STALE;
    try {
      return read();
    } finally {
      context = previous;
      run = outer;
      trim(this);
    }
  }

  /** Whether any tracked dependency holds a different value than when it was read. */
  changed(): boolean {
    const flags = this.flags;
    this.flags = flags & ~STALE;
    if (flags & DIRTY) return true;
    for (let link = this.deps; link; link = link.nextDep) {
      const dep = link.dep;
      if (dep.flags & COMPUTED) refresh(dep as Computed<unknown>);
      if (dep.version !== link.version) return true;
    }
    return false;
  }

  /** Whether the reaction has not been disposed. */
  get live(): boolean {
    return (this.flags & LIVE) !== 0;
  }

  /** Accept notifications again after `dispose`. */
  revive(): void {
    this.flags = LIVE | REACTION;
  }

  /** Drop every dependency; later notifications never arrive. */
  dispose(): void {
    if (!(this.flags & LIVE)) return;
    this.depsTail = undefined;
    trim(this);
    this.flags = REACTION;
  }
}

let context: Sub | undefined;
let run = 0;
let runs = 0;
let globalVersion = 0;
let depth = 0;
// Non-zero sends a write down its slow path. Counts running computeds; a transaction adds
// JOURNAL, so the one test in `write` serves both and a plain write pays for neither.
let deriving = 0;
const JOURNAL = 1 << 20;
let journal: (() => void)[] | undefined;
let flushing = false;
// A queue with its own count: truncating an array (`length = 0`) is a slow path in V8 and
// was 29% of a small write. Slots are cleared as they are delivered.
const pending: (Listener<unknown> | undefined)[] = [];
let queued = 0;
// Slots are cleared on pop so a deep walk does not pin dead links.
const stack: (Link | number | undefined)[] = [];
let top = 0;

// `Object.is`, written out: engines inline the comparison where the builtin is a call.
function same(left: unknown, right: unknown): boolean {
  return left === right
    ? left !== 0 || 1 / left === 1 / (right as number)
    : Number.isNaN(left) && Number.isNaN(right);
}

function isThenable(value: unknown): boolean {
  return (
    (typeof value === 'object' || typeof value === 'function') &&
    value !== null &&
    typeof (value as { then?: unknown }).then === 'function'
  );
}

// Both walks below use the shared stack above whatever a refresh in progress holds; neither
// runs user code, so they always return it to `base`.
function subscribe(first: Link): void {
  const base = top;
  let link = first;
  for (;;) {
    const dep = link.dep;
    const tail = dep.subsTail;
    link.prevSub = tail;
    link.nextSub = undefined;
    if (tail) tail.nextSub = link;
    else dep.subs = link;
    dep.subsTail = link;
    if (!tail && dep.flags & COMPUTED) {
      const node = dep as Computed<unknown>;
      // Marks it missed while unobserved are unknown, so validate once on the next read.
      node.flags = (node.flags | LIVE | OUTDATED) & ~NOTIFIED;
      if (node.flags & WATCHED) watchers.get(node)?.(true);
      for (let up = node.deps; up; up = up.nextDep) stack[top++] = up;
    }
    if (top === base) return;
    link = stack[--top] as Link;
    stack[top] = undefined;
  }
}

function unsubscribe(first: Link): void {
  const base = top;
  let link = first;
  for (;;) {
    const dep = link.dep;
    const { prevSub, nextSub } = link;
    if (prevSub) prevSub.nextSub = nextSub;
    else dep.subs = nextSub;
    if (nextSub) nextSub.prevSub = prevSub;
    else dep.subsTail = prevSub;
    link.prevSub = link.nextSub = undefined;
    if (!dep.subs && dep.flags & COMPUTED) {
      const node = dep as Computed<unknown>;
      node.flags &= ~LIVE;
      if (node.flags & WATCHED) watchers.get(node)?.(false);
      for (let up = node.deps; up; up = up.nextDep) stack[top++] = up;
    }
    if (top === base) return;
    link = stack[--top] as Link;
    stack[top] = undefined;
  }
}

// Removes the dependencies after `depsTail`: the ones the last run did not read.
function trim(sub: Sub): void {
  const tail = sub.depsTail;
  let stale = tail ? tail.nextDep : sub.deps;
  if (!stale) return;
  if (tail) tail.nextDep = undefined;
  else sub.deps = undefined;
  if (!(sub.flags & LIVE)) return;
  while (stale) {
    const next: Link | undefined = stale.nextDep;
    unsubscribe(stale);
    stale = next;
  }
}

function track(dep: Dep): void {
  const sub = context;
  if (!sub) return;
  // The stamp is tested before the in-order case, not after: measured the other way round,
  // repeated and reordered reads cost 20-30% more on V8 and a 1,000-input computed gained
  // nothing. A nested run restamps what it reads, so the outer run can link a node twice;
  // harmless, since marks are idempotent and both links are released together.
  if (dep.stamp === run) return;
  dep.stamp = run;
  const tail = sub.depsTail;
  const next = tail ? tail.nextDep : sub.deps;
  if (next && next.dep === dep) {
    next.version = dep.version;
    sub.depsTail = next;
    return;
  }
  const link = new Link(dep, sub, dep.version, next);
  if (tail) tail.nextDep = link;
  else sub.deps = link;
  sub.depsTail = link;
  if (sub.flags & LIVE) subscribe(link);
}

function mark(source: Source<unknown>): void {
  // Never reentered: `invalidate` only queues. Works above any refresh in progress and
  // leaves `top` where it found it.
  const base = top;
  let at = base;
  let link = source.subs;
  while (link) {
    const sub = link.sub;
    const flags = sub.flags;
    if (!(flags & NOTIFIED)) {
      sub.flags = flags | (link.dep === source ? NOTIFIED | OUTDATED | DIRTY : NOTIFIED | OUTDATED);
      if (flags & LISTENER) pending[queued++] = sub as Listener<unknown>;
      else if (flags & REACTION) (sub as Reaction).invalidate(sub as Reaction);
      else {
        const inner = (sub as Computed<unknown>).subs;
        if (inner) {
          if (link.nextSub) stack[at++] = link.nextSub;
          link = inner;
          continue;
        }
      }
    }
    if (link.nextSub) link = link.nextSub;
    else if (at > base) {
      link = stack[--at] as Link;
      stack[at] = undefined;
    } else break;
  }
}

// A cycle is found at the node that is read while running. Its path is filled in as the error
// unwinds through each computation on the way back to that node, so the hot path keeps no
// stack of running nodes.
class CycleError extends Error {
  path: string[] = [];
  closed = false;
  constructor(readonly origin: Computed<unknown>) {
    super('Reactive cycle');
  }
}
const nameOf = (node: Computed<unknown>) => node.fn.name || '<computed>';

function recompute(node: Computed<unknown>): void {
  const previous = context;
  const outer = run;
  const flags = node.flags;
  context = node;
  run = ++runs;
  node.depsTail = undefined;
  // Nothing can change this node's flags while it runs, so they are written twice: here and
  // once with the outcome.
  const settled = (flags | INIT) & ~(STALE | ERROR);
  node.flags = settled | RUNNING;
  deriving++;
  let value: unknown;
  let failed = false;
  try {
    value = node.fn();
    if (isThenable(value)) throw new TypeError('Reactive computations must be synchronous');
  } catch (error) {
    value = error;
    failed = true;
    if (error instanceof CycleError && !error.closed) {
      error.path.unshift(nameOf(node));
      if (node === error.origin) {
        error.closed = true;
        error.message = `Reactive cycle: ${error.path.join(' -> ')} -> ${nameOf(node)}`;
      }
    }
  }
  deriving--;
  context = previous;
  run = outer;
  // The run moved `depsTail`; the compiler still sees the `undefined` assigned above.
  const tail = node.depsTail as Link | undefined;
  if (tail ? tail.nextDep : node.deps) trim(node);
  if (failed) {
    // A failure is cached like a value and retried when a dependency read before it changes.
    node.flags = settled | ERROR;
    node.value = value;
    node.version++;
    return;
  }
  node.flags = settled;
  if (
    !(flags & INIT) ||
    flags & ERROR ||
    !(node.equal ? node.equal(node.value, value) : same(node.value, value))
  ) {
    node.value = value;
    node.version++;
  }
}

// Brings `root` up to date. Walks down through stale dependencies with an explicit stack,
// recomputing a node only when one of the values it read has a new version.
function refresh(root: Computed<unknown>): void {
  const rootFlags = root.flags;
  if (rootFlags & RUNNING) throw new CycleError(root);
  // Derive callbacks cannot write, so the global version is fixed for the whole walk.
  const current = globalVersion;
  if (rootFlags & LIVE ? !(rootFlags & OUTDATED) : root.seen === current) return;
  // One shared stack; a nested call (a derive callback reading a signal) works above `top`,
  // which is kept in a local and published only around `recompute`.
  const base = top;
  let at = base;
  // Levels entered through a dependency's only subscriber link. The way back from such a
  // dependency is that link (`dep.subs`), so nothing is pushed: a linear chain never touches
  // the stack. A real push saves the count and starts a new run of skipped levels.
  let skipped = 0;
  let node = root;
  // Invariant at `descend`: `node` is stale and not running.
  descend: for (;;) {
    let dirty = (node.flags & (INIT | DIRTY)) !== INIT;
    let link = dirty ? undefined : node.deps;
    for (;;) {
      while (link) {
        const dep = link.dep;
        if (dep.version !== link.version) {
          dirty = true;
          break;
        }
        const flags = dep.flags;
        if (
          flags & COMPUTED &&
          !(flags & LIVE ? !(flags & OUTDATED) : (dep as Computed<unknown>).seen === current)
        ) {
          if (flags & RUNNING) throw new CycleError(dep as Computed<unknown>);
          if (dep.subs === link && !link.nextSub) skipped++;
          else {
            stack[at++] = skipped;
            stack[at++] = link;
            skipped = 0;
          }
          node = dep as Computed<unknown>;
          continue descend;
        }
        link = link.nextDep;
      }
      if (dirty) {
        top = at;
        recompute(node);
        top = base;
        node.seen = current;
      } else {
        const flags = node.flags;
        // A live node is validated by its flags alone; only an unobserved one needs `seen`.
        if (flags & LIVE) node.flags = flags & ~STALE;
        else node.seen = current;
      }
      // Back in the parent: its dependency is now current, so one comparison decides.
      let parent: Link;
      if (skipped) {
        skipped--;
        parent = node.subs as Link;
      } else if (at === base) return;
      else {
        parent = stack[--at] as Link;
        stack[at] = undefined;
        skipped = stack[--at] as number;
      }
      node = parent.sub as Computed<unknown>;
      dirty = parent.dep.version !== parent.version;
      link = dirty ? undefined : parent.nextDep;
    }
  }
}

function readComputed<T>(node: Computed<T>): T {
  // Inlined freshness test: the common read of a clean node skips the walk entirely.
  const flags = node.flags;
  if (flags & RUNNING || !(flags & LIVE ? !(flags & OUTDATED) : node.seen === globalVersion))
    refresh(node as Computed<unknown>);
  if (context) track(node as Computed<unknown>);
  if (node.flags & ERROR) throw node.value;
  return node.value as T;
}

function write<T>(node: Source<T>, value: T): void {
  if (deriving) {
    if (deriving !== JOURNAL) throw new Error('A reactive computation cannot write a signal');
    const previous = node.value;
    (journal as (() => void)[]).push(() => write(node, previous));
  }
  if (node.equal ? node.equal(node.value, value) : same(node.value, value)) return;
  node.value = value;
  node.version++;
  globalVersion++;
  if (!node.subs) return;
  depth++;
  mark(node as Source<unknown>);
  leave();
}

function leave(): void {
  if (--depth || flushing || !queued) return;
  flushing = true;
  // Listeners run untracked. A write inside an effect can flush from within its tracked run.
  const previous = context;
  context = undefined;
  let errors: unknown[] | undefined;
  // Listeners queued by a delivery are appended and run in a later round of this same loop.
  let end = queued;
  let round = 0;
  for (let at = 0; at < queued; at++) {
    if (at === end) {
      end = queued;
      if (++round === 1000) {
        for (; at < end; at++) {
          (pending[at] as Listener<unknown>).flags &= ~NOTIFIED;
          pending[at] = undefined;
        }
        errors ??= [];
        errors.push(new Error('Reactive notification loop exceeded 1000 rounds'));
        break;
      }
    }
    const listener = pending[at] as Listener<unknown>;
    pending[at] = undefined;
    try {
      listener.deliver();
    } catch (error) {
      errors ??= [];
      errors.push(error);
    }
  }
  queued = 0;
  flushing = false;
  context = previous;
  if (!errors) return;
  if (errors.length === 1) throw errors[0];
  throw new AggregateError(errors, 'Reactive listeners failed');
}

function enqueue(reaction: Reaction): void {
  pending[queued++] = reaction as Listener<unknown>;
}

class Listener<T> extends Reaction {
  readonly listener: (value: T) => void;
  constructor(listener: (value: T) => void, equal: Equal<T>) {
    super(enqueue);
    this.flags |= LISTENER;
    this.listener = listener;
    this.equal = equal as Equal<never>;
  }
  seed(value: T): void {
    this.last = value;
  }
  deliver(): void {
    if (!(this.flags & LIVE)) return;
    this.flags &= ~STALE;
    // Exactly one dependency, linked by the first read in `subscribe`.
    const link = this.deps as Link;
    const dep = link.dep;
    if (dep.flags & COMPUTED) {
      refresh(dep as Computed<unknown>);
      if (dep.version === link.version) return;
      link.version = dep.version;
      if (dep.flags & ERROR && !(this.flags & SILENT)) throw dep.value;
    } else if (dep.version === link.version) return;
    else link.version = dep.version;
    if (this.flags & SILENT) {
      // Told on any change of state, a failure or a recovery included; given nothing.
      (this.listener as unknown as () => void)();
      return;
    }
    const value = dep.value as T;
    // A -> B -> A inside one batch bumps the version twice but publishes nothing.
    const equal = this.equal as Equal<T>;
    const last = this.last as T;
    if (equal ? equal(last, value) : same(last, value)) return;
    this.last = value;
    this.listener(value);
  }
}

const NODE = Symbol('delta.node');
const VIEW = Symbol('delta.readonly');
interface Bound<T> {
  [NODE]: Source<T> | Computed<T>;
  [VIEW]?: ReadonlySignal<T>;
}

function nodeOf<T>(target: unknown): Source<T> | Computed<T> {
  const node = (target as Partial<Bound<T>> | undefined)?.[NODE];
  if (!node) throw new TypeError('Signal methods must be called on their signal');
  return node;
}

// Shared method bodies, assigned to each signal. A shared prototype would save about 30 bytes
// a signal but `Object.setPrototypeOf` on a function costs 2x (JavaScriptCore) to 6x (V8) the
// creation time; measured in ADR-29.
const methods = {
  peek<T>(this: unknown): T {
    const node = nodeOf<T>(this);
    if (node.flags & COMPUTED) {
      refresh(node as Computed<unknown>);
      if (node.flags & ERROR) throw node.value;
    }
    return node.value as T;
  },
  subscribe<T>(this: unknown, listener: (value: T) => void, options?: SubscribeOptions) {
    const read = this as ReadonlySignal<T>;
    const reaction = new Listener(listener, nodeOf<T>(read).equal);
    try {
      const value = reaction.track(read);
      reaction.seed(value);
      if (options?.emitInitial) untracked(() => listener(value));
    } catch (error) {
      reaction.dispose();
      throw error;
    }
    return () => reaction.dispose();
  },
  set<T>(this: unknown, value: T): void {
    const node = (this as Bound<T> | undefined)?.[NODE] as Source<T> | undefined;
    if (node) write(node, value);
    else nodeOf(this);
  },
  update<T>(this: unknown, updater: (previous: T) => T): void {
    const node = nodeOf<T>(this) as Source<T>;
    write(node, updater(node.value));
  },
  asReadonly<T>(this: unknown): ReadonlySignal<T> {
    const bound = this as Bound<T>;
    const node = nodeOf<T>(bound) as Source<T>;
    let view = bound[VIEW];
    if (!view) {
      view = bind<ReadonlySignal<T>>(() => readSource(node), node);
      bound[VIEW] = view;
    }
    return view;
  },
};

function bind<S>(read: () => unknown, node: object, writable = false): S {
  const view = read as unknown as WritableSignal<unknown> & Record<symbol, object>;
  view[NODE] = node;
  view.peek = methods.peek;
  view.subscribe = methods.subscribe;
  if (writable) {
    view.set = methods.set;
    view.update = methods.update;
    view.asReadonly = methods.asReadonly;
  }
  // Development instrumentation read by `@joinbud/devtools`' `inspectRuntime`. The literal check
  // lets a bundler drop this block from production builds.
  if ((import.meta as { env?: { JOINBUD_INSPECT?: boolean } }).env?.JOINBUD_INSPECT === true) {
    const inspected = node as Source<unknown>;
    Object.defineProperty(view, Symbol.for('joinbud.inspect.v1'), {
      value: () => {
        let observers = 0;
        for (let link = inspected.subs; link; link = link.nextSub) observers++;
        return { kind: 'signal', revision: inspected.version, observers };
      },
    });
  }
  return view as unknown as S;
}

function readSource<T>(node: Source<T>): T {
  if (context) track(node as Source<unknown>);
  return node.value;
}

/**
 * Create a writable source value.
 * @typeParam T - Stored value.
 * @param initial - First value.
 * @param options - Equality policy.
 * @returns A callable signal with `set`, `update`, `peek`, `subscribe` and `asReadonly`.
 */
export function signal<T>(initial: T, options?: SignalOptions<T>): WritableSignal<T> {
  const node = new Source(initial, options?.equal);
  return bind(() => readSource(node), node, true);
}

/**
 * Create a lazy cached value derived from other signals.
 * @typeParam T - Derived value.
 * @param compute - Pure synchronous derivation; a thrown error is cached until an input changes.
 * @param options - Equality policy; an equal result notifies nobody.
 * @returns A read-only callable signal.
 */
export function computed<T>(compute: () => T, options?: SignalOptions<T>): ReadonlySignal<T> {
  const node = new Computed(compute, options?.equal);
  return bind(() => readComputed(node), node);
}

/**
 * Read signals without adding dependencies to the surrounding computation.
 * @typeParam T - Callback result.
 * @param read - Reads to isolate.
 * @returns The callback result.
 */
export function untracked<T>(read: () => T): T {
  const previous = context;
  context = undefined;
  try {
    return read();
  } finally {
    context = previous;
  }
}

/**
 * Be told whenever a signal's state changes, without receiving it: a new value, a failure,
 * or a recovery. What a framework adapter needs to schedule a re-read; `subscribe` delivers
 * values and says nothing when a computed starts to fail.
 * @param source - A Delta signal.
 * @param notify - Called after the outermost batch. Read the signal again to get the state.
 * @returns Idempotent unsubscribe.
 */
export function observe(source: ReadonlySignal<unknown>, notify: () => void): () => void {
  const reaction = new Listener<unknown>(notify, undefined);
  reaction.flags |= SILENT;
  try {
    reaction.track(source);
  } catch {
    // Failing right now: the dependency is linked all the same, so a recovery is reported.
  }
  if (!reaction.deps) {
    reaction.dispose();
    throw new TypeError('observe needs a Delta signal');
  }
  return () => reaction.dispose();
}

/**
 * One evaluation's reads, kept without subscribing until the consumer commits.
 * @typeParam T - Value the evaluation returned.
 */
export interface ReadCapture<T> {
  /** Value produced by the evaluation. */
  readonly value: T;
  /** Whether every signal read still holds the value seen during the evaluation. */
  isCurrent(): boolean;
  /**
   * Be told when a signal the evaluation read may have changed.
   * @param notify - Called after the outermost batch; check `isCurrent` or evaluate again.
   * @returns Idempotent release; the last release detaches from the graph.
   */
  subscribe(notify: () => void): () => void;
}

// Tracks one evaluation while detached, so a discarded render leaves nothing in the graph.
// Attaches on the first subscriber and detaches, keeping its dependency list, on the last.
class Capture<T> extends Listener<T> implements ReadCapture<T> {
  readonly value: T;
  private subscribers: (() => void)[] = [];
  constructor(read: () => T) {
    super(() => {}, undefined);
    this.flags = REACTION | LISTENER;
    deriving++;
    try {
      this.value = this.track(read);
    } finally {
      deriving--;
    }
  }
  isCurrent(): boolean {
    return !this.changed();
  }
  override deliver(): void {
    if (!(this.flags & LIVE)) return;
    this.flags &= ~STALE;
    for (const notify of this.subscribers.slice()) notify();
  }
  subscribe = (notify: () => void): (() => void) => {
    this.subscribers.push(notify);
    if (this.subscribers.length === 1) {
      this.flags |= LIVE;
      for (let link = this.deps; link; link = link.nextDep) subscribe(link);
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.subscribers.splice(this.subscribers.indexOf(notify), 1);
      if (this.subscribers.length) return;
      this.flags &= ~LIVE;
      for (let link = this.deps; link; link = link.nextDep) unsubscribe(link);
    };
  };
}

/**
 * Evaluate a pure calculation and record the signals it reads, without subscribing to them.
 * What a renderer needs: a render attempt that React throws away costs nothing, and one it
 * commits subscribes afterwards. Writing a signal inside `read` throws.
 * @typeParam T - Value the calculation returns.
 * @param read - Synchronous calculation; its signal reads are recorded.
 * @returns The value, a freshness test and a deferred subscription.
 */
export function captureReads<T>(read: () => T): ReadCapture<T> {
  return new Capture(read);
}

/**
 * A source signal without write methods, for a value its creator alone may change through
 * `poke`. One closure and one node: what a collection keeps per observed row. Internal.
 */
export function cell<T>(initial: T, equal?: (previous: T, next: T) => boolean): ReadonlySignal<T> {
  const node = new Source(initial, equal);
  return bind(() => readSource(node), node);
}

/** Write a signal created by `cell`. Internal. */
export function poke<T>(target: ReadonlySignal<T>, value: T): void {
  write(nodeOf<T>(target) as Source<T>, value);
}

/** Whether anything is subscribed to a signal right now. Internal. */
export function subscribed(target: ReadonlySignal<unknown>): boolean {
  return nodeOf<unknown>(target).subs !== undefined;
}

/** The undo log of the running transaction, if any. Internal. */
export function journaling(): (() => void)[] | undefined {
  return journal;
}

/**
 * Run `change` recording an undo step for every signal write. Internal: `transaction.ts`.
 * @returns What `change` returned and the steps, oldest first; they are not replayed here.
 */
export function recorded<T>(change: () => T): {
  log: (() => void)[];
  result?: T;
  error?: unknown;
  failed: boolean;
} {
  if (deriving)
    throw new Error(
      journal
        ? 'Transactions cannot be nested'
        : 'A reactive computation cannot start a transaction',
    );
  const log: (() => void)[] = [];
  journal = log;
  deriving = JOURNAL;
  try {
    return { log, result: change(), failed: false };
  } catch (error) {
    return { log, error, failed: true };
  } finally {
    journal = undefined;
    deriving = 0;
  }
}

// Kept beside the graph, not on the node, so watching adds no field to any signal.
const watchers = new WeakMap<object, (live: boolean) => void>();

/**
 * Report when a computed gains its first subscriber and loses its last. Internal.
 * The watcher runs while the graph is being relinked: it may only record the fact.
 */
export function onLiveness<T>(target: ReadonlySignal<T>, watcher: (live: boolean) => void): void {
  const node = (target as unknown as Bound<T>)[NODE] as Computed<T>;
  node.flags |= WATCHED;
  watchers.set(node, watcher);
}

/** What `inspect` in devtools reports about one signal. */
export interface Inspection {
  /** A source signal or a computed. */
  readonly kind: 'signal' | 'computed';
  /** Times the value has changed. */
  readonly version: number;
  /** Direct subscribers: computeds that are themselves observed, listeners and effects. */
  readonly subscribers: number;
  /** Signals read by the last evaluation; 0 for a source or a computed never evaluated. */
  readonly dependencies: number;
  /** Whether anything is subscribed, directly or through other computeds. */
  readonly observed: boolean;
  /** A computed that will check its inputs on its next read: one changed, or it was just observed. */
  readonly stale: boolean;
  /** A computed whose last evaluation threw. */
  readonly failed: boolean;
}

/** One node of the graph as devtools sees it. Internal: `devtools.ts`. */
export interface GraphNode {
  /** What sort of node it is. */
  readonly kind: 'signal' | 'computed' | 'listener' | 'effect';
  /** A computed's function name, when it has one. */
  readonly name: string;
  /** Times the value changed; 0 for listeners and effects. */
  readonly version: number;
  /** What it reads, in read order. */
  readonly dependencies: readonly object[];
  /** What reads it. */
  readonly subscribers: readonly object[];
}

/** The node behind a signal, as an opaque identity. Internal: `devtools.ts`. */
export function nodeHandle(target: ReadonlySignal<unknown>): object {
  return nodeOf<unknown>(target);
}

/** Read one node's edges without evaluating anything. Internal: `devtools.ts`. */
export function graphNode(handle: object): GraphNode {
  const node = handle as Computed<unknown>;
  const flags = node.flags;
  const dependencies: object[] = [];
  const subscribers: object[] = [];
  if (flags & (COMPUTED | REACTION))
    for (let link = node.deps; link; link = link.nextDep) dependencies.push(link.dep);
  if (!(flags & REACTION))
    for (let link = node.subs; link; link = link.nextSub) subscribers.push(link.sub);
  return {
    kind:
      flags & REACTION
        ? flags & LISTENER
          ? 'listener'
          : 'effect'
        : flags & COMPUTED
          ? 'computed'
          : 'signal',
    name: flags & COMPUTED ? node.fn.name : '',
    version: flags & REACTION ? 0 : node.version,
    dependencies,
    subscribers,
  };
}

/** Read a signal's graph state without evaluating it. Internal: `devtools.ts`. */
export function describe(target: ReadonlySignal<unknown>): Inspection {
  const node = nodeOf<unknown>(target) as Computed<unknown>;
  const derived = (node.flags & COMPUTED) !== 0;
  let subscribers = 0;
  for (let link = node.subs; link; link = link.nextSub) subscribers++;
  let dependencies = 0;
  if (derived) for (let link = node.deps; link; link = link.nextDep) dependencies++;
  return {
    kind: derived ? 'computed' : 'signal',
    version: node.version,
    subscribers,
    dependencies,
    observed: subscribers > 0,
    stale:
      derived && (node.flags & LIVE ? (node.flags & OUTDATED) !== 0 : node.seen !== globalVersion),
    failed: derived && (node.flags & ERROR) !== 0,
  };
}

/** Whether a computed, effect or watch is collecting reads right now. Internal. */
export function tracking(): boolean {
  return context !== undefined;
}

/**
 * Apply writes immediately and deliver subscriptions once, after the outermost batch.
 * Not a transaction: writes made before a throw remain.
 * @typeParam T - Callback result; a thenable is rejected.
 * @param change - Synchronous writes and reads.
 * @returns The callback result.
 */
export function batch<T>(change: () => T): T {
  depth++;
  let result: T;
  try {
    result = change();
  } catch (error) {
    try {
      leave();
    } catch (listeners) {
      // Both failed: report both, the callback's first, as @joinbud/signals does.
      const more = listeners instanceof AggregateError ? listeners.errors : [listeners];
      throw new AggregateError([error, ...more], 'batch and its listeners failed');
    }
    throw error;
  }
  leave();
  if (isThenable(result)) throw new TypeError('batch callbacks must be synchronous');
  return result;
}

// V8 holds hidden classes weakly. When a whole graph is collected and nothing of a kind
// survives (a server that builds one graph per request, a test that tears everything down),
// the classes go with it, the inline caches that knew them are cleared and the kernel is
// deoptimised: 2.7x slower on the next graph, measured in ADR-29. One permanent, never
// written instance of each kind (source, readonly view, computed, listener, link) keeps
// them. They hang off `methods`, which every signal needs, so no bundler can drop them.
const anchorSource = signal(0);
const anchorComputed = computed(() => anchorSource());
anchorComputed.subscribe(() => {});
(methods as { anchors?: unknown }).anchors = [
  anchorSource,
  anchorSource.asReadonly(),
  anchorComputed,
];
