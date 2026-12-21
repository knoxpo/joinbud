/** Controls initial delivery to a new value observer. */
export interface SubscribeOptions {
  /** Deliver the current value synchronously on subscription. Defaults to false. */
  emitInitial?: boolean;
}

/**
 * Configures how writes are compared before publication.
 * @typeParam T - Stored value type.
 */
export interface SignalOptions<T> {
  /** Treat two values as equivalent. The default comparator is Object.is. */
  equal?: (left: T, right: T) => boolean;
}

/**
 * Provides synchronous reads and observation of one value.
 * @typeParam T - Value delivered to readers and observers.
 */
export interface ReadonlySignal<T> {
  /**
   * Reads the current value.
   * @returns The most recently accepted value.
   */
  (): T;
  /**
   * Reads without registering a dependency. Call it on the signal (`count.peek()`):
   * signal methods are shared and do not work once detached from it.
   * @param this - The signal the method is called on.
   * @returns The current value by reference.
   */
  peek(this: ReadonlySignal<T>): T;
  /**
   * Registers an observer for subsequent changes. Call it on the signal.
   * @param this - The signal the method is called on.
   * @param listener - Receives each published value.
   * @param options - Controls synchronous initial delivery.
   * @returns An idempotent function that removes this subscription.
   */
  subscribe(
    this: ReadonlySignal<T>,
    listener: (value: T) => void,
    options?: SubscribeOptions,
  ): () => void;
}

/**
 * Adds value replacement and updates to a readable signal.
 * @typeParam T - Stored value type.
 */
export interface WritableSignal<T> extends ReadonlySignal<T> {
  /**
   * Publishes a replacement when the equality comparator detects a change. Unlike the other
   * methods it is bound to its signal, so it can be passed as a callback: `onChange={draft.set}`.
   * @param value - Candidate replacement.
   */
  set(value: T): void;
  /**
   * Applies a synchronous update to the current value. Call it on the signal.
   * @param this - The signal the method is called on.
   * @param updater - Computes a replacement from the last accepted value.
   */
  update(this: WritableSignal<T>, updater: (value: T) => T): void;
  /**
   * Returns a stable read-only view of this signal. Call it on the signal.
   * @param this - The signal the method is called on.
   * @returns A callable view sharing the underlying value and subscriptions.
   */
  asReadonly(this: WritableSignal<T>): ReadonlySignal<T>;
}

let collector: Tracker | undefined;
let epoch = 0;
let depth = 0;
let settling = false;
let writeBarrier = 0;
const evaluating: Computed<unknown>[] = [];
// Work that runs at the next batch boundary. Entries are the observers themselves, so
// queueing allocates nothing.
interface Pending {
  notify(): void;
}
const pending = new Set<Pending>();
const NONE: never[] = [];
// Longest dependency list, in slots (three per input), searched linearly for a repeated input.
const SCAN = 48;
// Slots per input in a dependency list: node, version, edge.
const STRIDE = 3;

/** Anything a consumer can depend on: a writable source or a computed value. */
interface Node {
  version: number;
  /** Bring the value up to date. A source has nothing to do. */
  refresh(): void;
  /** Start telling `observer` about changes; the returned edge stops it. */
  observe(observer: Observer): Edge;
  forget(edge: Edge): void;
}
/** Told when an input changed, or may have. */
interface Observer {
  invalidated(): void;
}

// One observer's entry in a node's observer list. The list is doubly linked in attach order,
// so attaching and detaching need no hashing and a node with no observers allocates nothing.
// Unlinking keeps the entry's own links, so a walk that is standing on it can continue.
class Edge {
  prev: Edge | undefined = undefined;
  next: Edge | undefined = undefined;
  linked = true;
  constructor(readonly observer: Observer) {}
}
interface ObserverList {
  head: Edge | undefined;
  tail: Edge | undefined;
  count: number;
}
function link(list: ObserverList, observer: Observer): Edge {
  const edge = new Edge(observer);
  const tail = list.tail;
  edge.prev = tail;
  if (tail) tail.next = edge;
  else list.head = edge;
  list.tail = edge;
  list.count++;
  return edge;
}
/** Removes `edge`; false when it was already gone. */
function unlink(list: ObserverList, edge: Edge): boolean {
  if (!edge.linked) return false;
  edge.linked = false;
  const { prev, next } = edge;
  if (prev) prev.next = next;
  else list.head = next;
  if (next) next.prev = prev;
  else list.tail = prev;
  list.count--;
  return true;
}

// Tracker and Computed state bits.
const ATTACHED = 1;
const INITIALIZED = 2;
const DIRTY = 4;
const COMPUTING = 8;
const DERIVING = 16;
const VALUE = 32;
const FAILED = 64;

function report(errors: unknown[]) {
  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) throw new AggregateError(errors, 'Reactive callbacks failed');
}

function settle(errors: unknown[]) {
  if (depth || settling) return;
  settling = true;
  try {
    let rounds = 0;
    while (pending.size) {
      if (++rounds > 1000) {
        pending.clear();
        errors.push(new Error('Reactive notification loop exceeded 1000 rounds'));
        break;
      }
      const jobs = [...pending];
      pending.clear();
      for (const job of jobs) {
        const parent = collector;
        collector = undefined;
        try {
          job.notify();
        } catch (error) {
          errors.push(error);
        } finally {
          collector = parent;
        }
      }
    }
  } finally {
    settling = false;
  }
}

// Closes an internal notification boundary opened with depth++.
function leave() {
  depth--;
  if (depth || settling || !pending.size) return;
  const errors: unknown[] = [];
  settle(errors);
  report(errors);
}

function sync<T>(value: T): T {
  if (
    (typeof value === 'object' || typeof value === 'function') &&
    value !== null &&
    typeof (value as { then?: unknown }).then === 'function'
  ) {
    throw new TypeError('Reactive callbacks must be synchronous');
  }
  return value;
}

/**
 * Read signals without adding dependencies to the surrounding evaluation.
 * @typeParam T - Synchronous callback result.
 * @param read - Operation whose reads should be isolated from the caller.
 * @returns The callback result.
 */
export function untracked<T>(read: () => T): T {
  const parent = collector;
  collector = undefined;
  try {
    return read();
  } finally {
    collector = parent;
  }
}

/**
 * Defer value observers until the outermost synchronous batch completes.
 * @typeParam T - Synchronous callback result.
 * @param change - Writes and explicit reads to perform in one notification boundary.
 * @returns The callback result after queued observers settle.
 */
export function batch<T>(change: () => T): T {
  depth++;
  const errors: unknown[] = [];
  let result: T | undefined;
  try {
    result = sync(change());
  } catch (error) {
    errors.push(error);
  } finally {
    depth--;
    settle(errors);
  }
  report(errors);
  return result as T;
}

function changeAllowed() {
  if (writeBarrier) throw new Error('Signal write during a computation or comparison');
}

// Owns one consumer's dependency list. An unobserved consumer retains its inputs for
// version checks, but inputs do not retain it. The first/last observer attaches/detaches
// the reverse edges.
//
// Inputs are kept in read order. An evaluation that reads the same inputs in the same
// order only refreshes versions in place; `next` is allocated when the order diverges.
abstract class Tracker implements Observer {
  // Inputs in read order as [node, version, edge, node, version, edge, ...]: one allocation
  // per list. `edge` is this consumer's entry in the input's observer list while attached.
  deps: unknown[] = NONE;
  flags = 0;
  // Epoch at which the inputs were last known to match the recorded versions.
  protected checked = -1;
  // Slots of `deps` matched so far by an evaluation that still follows the previous order.
  private cursor = 0;
  // Set when this evaluation's reads stop matching the previous order. `index` appears only
  // once the list is too long to scan for a repeated input.
  private next: unknown[] | undefined = undefined;
  private index: Map<Node, number> | undefined = undefined;

  /** An input changed, or may have. */
  abstract invalidated(): void;

  record(dep: Node, version: number) {
    let next = this.next;
    if (!next) {
      const deps = this.deps;
      const at = this.cursor;
      if (deps[at] === dep) {
        deps[at + 1] = version;
        this.cursor = at + STRIDE;
        return;
      }
      if (at === 0) {
        this.next = [dep, version, undefined];
        return;
      }
      // A repeated read keeps the list as it is.
      if (at <= SCAN) {
        for (let i = at - STRIDE; i >= 0; i -= STRIDE) {
          if (deps[i] === dep) {
            deps[i + 1] = version;
            return;
          }
        }
      }
      next = deps.slice(0, at);
      this.next = next;
      if (at > SCAN) {
        const index = new Map<Node, number>();
        for (let i = 0; i < at; i += STRIDE) index.set(next[i] as Node, i);
        this.index = index;
      }
    }
    let index = this.index;
    if (index) {
      const seen = index.get(dep);
      if (seen !== undefined) {
        next[seen + 1] = version;
        return;
      }
    } else {
      for (let i = next.length - STRIDE; i >= 0; i -= STRIDE) {
        if (next[i] === dep) {
          next[i + 1] = version;
          return;
        }
      }
      if (next.length === SCAN) {
        index = new Map();
        for (let i = 0; i < SCAN; i += STRIDE) index.set(next[i] as Node, i);
        this.index = index;
      }
    }
    index?.set(dep, next.length);
    next.push(dep, version, undefined);
  }

  /** Inputs read so far by an evaluation that is still running. */
  eachRead(visit: (dep: Node, version: number) => void) {
    const deps = this.next ?? this.deps;
    const count = this.next ? deps.length : this.cursor;
    for (let i = 0; i < count; i += STRIDE) visit(deps[i] as Node, deps[i + 1] as number);
  }

  start() {
    collector = this;
    this.cursor = 0;
    this.next = undefined;
    this.index = undefined;
  }

  finish(parent: Tracker | undefined, before: number) {
    collector = parent;
    const next = this.next;
    const old = this.deps;
    if (next) {
      const index = this.index;
      this.deps = next;
      this.next = undefined;
      this.index = undefined;
      if (this.flags & ATTACHED) {
        // The slots below `cursor` are unchanged and keep their edges. An input that moved
        // carries its edge to its new slot; one no longer read lets go of it.
        for (let i = this.cursor; i < old.length; i += STRIDE) {
          const dep = old[i] as Node;
          let at = index?.get(dep) ?? -1;
          if (!index)
            for (let j = this.cursor; j < next.length; j += STRIDE)
              if (next[j] === dep) {
                at = j;
                break;
              }
          if (at === -1) dep.forget(old[i + 2] as Edge);
          else next[at + 2] = old[i + 2];
        }
        for (let i = this.cursor; i < next.length; i += STRIDE)
          if (!next[i + 2]) next[i + 2] = (next[i] as Node).observe(this);
      }
    } else if (this.cursor < old.length) {
      if (this.flags & ATTACHED)
        for (let i = this.cursor; i < old.length; i += STRIDE)
          (old[i] as Node).forget(old[i + 2] as Edge);
      old.length = this.cursor;
    }
    this.flags |= INITIALIZED;
    this.checked = before;
    // A first-time effect can write a newly read input before its reverse
    // edge is attached. Do not lose that change when publishing new edges.
    if (this.flags & ATTACHED && before !== epoch && this.changed()) {
      depth++;
      try {
        this.invalidated();
      } finally {
        leave();
      }
    }
  }

  changed(): boolean {
    if (!(this.flags & INITIALIZED)) return true;
    const deps = this.deps;
    for (let i = 0; i < deps.length; i += STRIDE) {
      const dep = deps[i] as Node;
      dep.refresh();
      if (dep.version !== deps[i + 1]) return true;
    }
    return false;
  }

  track<T>(read: () => T): T {
    const parent = collector;
    const before = epoch;
    this.start();
    try {
      return read();
    } finally {
      this.finish(parent, before);
    }
  }

  private observeAll(deps: unknown[]) {
    for (let i = 0; i < deps.length; i += STRIDE) deps[i + 2] = (deps[i] as Node).observe(this);
  }

  attach(next: boolean) {
    if (next === ((this.flags & ATTACHED) !== 0)) return;
    this.flags ^= ATTACHED;
    const deps = this.deps;
    if (!next) {
      for (let i = 0; i < deps.length; i += STRIDE) {
        const edge = deps[i + 2] as Edge;
        deps[i + 2] = undefined;
        (deps[i] as Node).forget(edge);
      }
      return;
    }
    if (!deps.length) return;
    if (this.checked === epoch) {
      // Validated since the last write anywhere: nothing can have moved. This is the usual
      // case, a component subscribing in the same tick it rendered.
      this.observeAll(deps);
      return;
    }
    // Inputs may have moved while no reverse edge existed (a write between a
    // render and its commit). Without this recheck the node reads as clean.
    // One boundary covers the nested attachments so observers hear about it once.
    depth++;
    try {
      this.observeAll(deps);
      if (this.flags & INITIALIZED && this.changed()) this.invalidated();
    } finally {
      leave();
    }
  }
}

/** What a reaction tells when one of its inputs changed, or may have. Internal. */
export interface ReactionTarget {
  invalidate(): void;
}

/**
 * Tracks one consumer's reads and tells `target` about changes: at the batch boundary, or,
 * when `direct`, during propagation. A direct target must run no user code (a scheduler's
 * enqueue), so it cannot observe a torn graph. Internal to the package.
 *
 * Value subscribers and lifecycle jobs share this one class on purpose. V8 keeps a call site
 * fast for up to four receiver shapes, and every tracker class reaches the same hot sites
 * (`record`, `invalidated`): Computed, Linked, Reaction and Capture use all four.
 */
export class Reaction extends Tracker implements Pending {
  private disposed = false;
  constructor(
    private readonly target: ReactionTarget,
    private readonly direct: boolean,
  ) {
    super();
    this.attach(true);
  }
  invalidated() {
    if (!this.direct) pending.add(this);
    else if (!this.disposed) this.target.invalidate();
  }
  notify() {
    if (!this.disposed) this.target.invalidate();
  }
  dispose() {
    this.disposed = true;
    pending.delete(this);
    this.attach(false);
  }
}

/** One immutable render evaluation with subscriptions deferred until the consumer commits.
 * @typeParam T - Value returned by the synchronous render calculation.
 */
export interface ReadCapture<T> {
  /** Value produced during this evaluation. */
  readonly value: T;
  /** Whether every dependency still matches the version seen in this evaluation. */
  isCurrent(): boolean;
  /** Subscribe to invalidations affecting this evaluation and release them on cleanup.
   * @param notify - Callback used to recheck the snapshot.
   * @returns An idempotent release for this subscription.
   */
  subscribe(notify: () => void): () => void;
}

/** Evaluate against a private dependency set without attaching subscriptions during rendering.
 * @typeParam T - Synchronous render result.
 * @param read - Pure render calculation whose dynamic signal dependencies will be recorded.
 * @returns A captured result that may be discarded or subscribed after commit.
 */
export function captureSignalReads<T>(read: () => T): ReadCapture<T> {
  return new Capture(read);
}

// One render's reads. The common case, one subscriber, allocates the capture, its dependency
// list and edges, and the release function.
class Capture<T> extends Tracker implements ReadCapture<T>, Pending {
  readonly value: T;
  private subscribers: (() => void)[] = NONE;
  constructor(read: () => T) {
    super();
    const parent = collector;
    const before = epoch;
    this.start();
    writeBarrier++;
    try {
      this.value = sync(read());
    } finally {
      writeBarrier--;
      this.finish(parent, before);
    }
  }
  isCurrent() {
    return !this.changed();
  }
  invalidated() {
    pending.add(this);
  }
  notify() {
    const subscribers = this.subscribers;
    if (subscribers.length === 1) subscribers[0]();
    else for (const callback of subscribers.slice()) callback();
  }
  // A field, not a method: React's useSyncExternalStore calls it detached from the capture.
  subscribe = (notify: () => void): (() => void) => {
    if (this.subscribers === NONE) this.subscribers = [notify];
    else this.subscribers.push(notify);
    this.attach(true);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      // `notify` iterates a copy, so editing in place is safe. Equal callbacks are
      // interchangeable: removing any one of them is enough.
      const subscribers = this.subscribers;
      subscribers.splice(subscribers.indexOf(notify), 1);
      if (!subscribers.length) {
        this.subscribers = NONE;
        this.attach(false);
        pending.delete(this);
      }
    };
  };
}

// Read once so an unbundled host does not pay for the lookup on every signal.
const INSPECT =
  (import.meta as { env?: { JOINBUD_INSPECT?: boolean } }).env?.JOINBUD_INSPECT === true;

type Equal<T> = ((left: T, right: T) => boolean) | undefined;

function same<T>(equal: Equal<T>, left: T, right: T): boolean {
  if (!equal) return Object.is(left, right);
  const parent = collector;
  collector = undefined;
  writeBarrier++;
  try {
    return sync(equal(left, right));
  } finally {
    writeBarrier--;
    collector = parent;
  }
}

function publish(list: ObserverList) {
  for (let edge = list.head; edge; edge = edge.next) if (edge.linked) edge.observer.invalidated();
}

// Delivers one source's changes to one listener at the batch boundary.
class Listener<T> implements Observer, Pending {
  private active = true;
  private readonly edge: Edge;
  constructor(
    private readonly source: Source<T>,
    private readonly listener: (value: T) => void,
    private last: T,
  ) {
    this.edge = source.observe(this);
  }
  invalidated() {
    pending.add(this);
  }
  notify() {
    if (!this.active) return;
    const value = this.source.value;
    if (same(this.source.equal, this.last, value)) return;
    this.last = value;
    this.listener(value);
  }
  stop() {
    if (!this.active) return;
    this.active = false;
    pending.delete(this);
    this.source.forget(this.edge);
  }
}

// A writable value. It never tracks, so it carries no dependency list.
class Source<T> implements Node, ObserverList {
  version = 0;
  head: Edge | undefined = undefined;
  tail: Edge | undefined = undefined;
  count = 0;
  constructor(
    public value: T,
    readonly equal: Equal<T>,
  ) {}

  refresh() {}

  peek(): T {
    return this.value;
  }

  observerCount() {
    return this.count;
  }

  observe(observer: Observer) {
    return link(this, observer);
  }

  forget(edge: Edge) {
    unlink(this, edge);
  }

  read(): T {
    collector?.record(this, this.version);
    return this.value;
  }

  set(next: T) {
    changeAllowed();
    if (same(this.equal, this.value, next)) return;
    this.value = next;
    this.version++;
    epoch++;
    if (!this.count) return;
    depth++;
    try {
      publish(this);
    } finally {
      leave();
    }
  }

  subscribe(listener: (value: T) => void, subscription: SubscribeOptions = {}) {
    const entry = new Listener(this, listener, this.value);
    if (subscription.emitInitial) {
      try {
        untracked(() => listener(this.value));
      } catch (error) {
        entry.stop();
        throw error;
      }
    }
    return () => entry.stop();
  }
}

// A lazily derived value. Unobserved, it retains its inputs for version checks but they
// do not retain it.
class Computed<T> extends Tracker implements Node, ObserverList {
  version = 0;
  protected value: unknown = undefined;
  head: Edge | undefined = undefined;
  tail: Edge | undefined = undefined;
  count = 0;

  constructor(
    protected readonly derive: () => T,
    readonly equal: Equal<T>,
  ) {
    super();
    this.flags = DIRTY;
  }

  /** Hook for a linked signal to remember the value it settled on. */
  protected accepted(_value: T) {}

  protected accept(value: T) {
    if (this.flags & VALUE && same(this.equal, this.value as T, value)) {
      this.accepted(this.value as T);
      return false;
    }
    this.flags = (this.flags & ~FAILED) | VALUE;
    this.value = value;
    this.accepted(value);
    this.version++;
    return true;
  }

  invalidated() {
    if (this.flags & DIRTY) return;
    this.flags |= DIRTY;
    publish(this);
  }

  refresh() {
    if (this.checked === epoch || (!(this.flags & DIRTY) && this.count)) return;
    if (this.flags & COMPUTING) this.cycle();
    this.flags |= COMPUTING;
    evaluating.push(this as Computed<unknown>);
    try {
      if (!(this.flags & (VALUE | FAILED)) || this.changed()) {
        const parent = collector;
        const before = epoch;
        let value: T;
        this.start();
        this.flags |= DERIVING;
        writeBarrier++;
        try {
          value = sync(this.derive());
        } finally {
          writeBarrier--;
          this.flags &= ~DERIVING;
          this.finish(parent, before);
        }
        this.accept(value);
      }
    } catch (error) {
      this.flags = (this.flags & ~VALUE) | FAILED;
      this.value = error;
      this.version++;
    } finally {
      evaluating.pop();
      this.flags &= ~(COMPUTING | DIRTY);
      this.checked = epoch;
    }
  }

  // A dynamic cycle can disappear when an external branch condition changes.
  // Preserve the conditions already read, without installing cyclic edges.
  private cycle(): never {
    const members = evaluating.slice(evaluating.indexOf(this as Computed<unknown>));
    const inside = new Set<Node>(members);
    const reader = collector;
    if (reader) {
      for (const member of members) {
        if (!(member.flags & DERIVING) || member === reader) continue;
        member.eachRead((input, version) => {
          if (!inside.has(input)) reader.record(input, version);
        });
      }
    }
    const label = (node: Computed<unknown>) => node.derive.name || 'computed';
    throw new Error(
      `Reactive dependency cycle: ${[...members, this as Computed<unknown>].map(label).join(' -> ')}`,
    );
  }

  observe(observer: Observer) {
    const edge = link(this, observer);
    this.attach(true);
    return edge;
  }

  forget(edge: Edge) {
    if (unlink(this, edge) && !this.count) this.attach(false);
  }

  read(): T {
    this.refresh();
    collector?.record(this, this.version);
    if (this.flags & VALUE) return this.value as T;
    throw this.value;
  }

  peek(): T {
    const parent = collector;
    collector = undefined;
    try {
      return this.read();
    } finally {
      collector = parent;
    }
  }

  subscribe(listener: (value: T) => void, subscription: SubscribeOptions = {}) {
    let last: T;
    const read = () => this.read();
    // Closures rather than a subscription class: on V8 the class made deep chains about 25%
    // slower, measured with benchmarks/signals-compare.ts.
    const reaction: Reaction = new Reaction(
      {
        invalidate: () => {
          if (!reaction.changed()) return;
          const value = reaction.track(read);
          if (!same(this.equal, last, value)) {
            last = value;
            listener(value);
          }
        },
      },
      false,
    );
    try {
      last = reaction.track(read);
      if (subscription.emitInitial) untracked(() => listener(last));
    } catch (error) {
      reaction.dispose();
      throw error;
    }
    return () => reaction.dispose();
  }

  protected written() {
    epoch++;
    if (!this.count) return;
    depth++;
    try {
      publish(this);
    } finally {
      leave();
    }
  }

  observerCount() {
    return this.count;
  }
}

// A computed value that also accepts manual writes until its source changes.
class Linked<T> extends Computed<T> {
  constructor(
    derive: () => T,
    equal: Equal<T>,
    private readonly onValue: (value: T) => void,
  ) {
    super(derive, equal);
  }
  protected accepted(value: T) {
    this.onValue(value);
  }
  set(next: T) {
    changeAllowed();
    this.refresh();
    if (this.accept(next)) this.written();
  }
}

type Readable<T> = Source<T> | Computed<T>;

function inspectable<S extends object>(
  view: S,
  node: { version: number; observerCount(): number },
): S {
  // The literal check must stay here: a bundler replaces it with a constant and drops this
  // block from production builds, which it does not do through the variable alone.
  if (
    INSPECT &&
    (import.meta as { env?: { JOINBUD_INSPECT?: boolean } }).env?.JOINBUD_INSPECT === true
  ) {
    Object.defineProperty(view, Symbol.for('joinbud.inspect.v1'), {
      value: () => ({
        kind: 'signal',
        revision: node.version,
        observers: node.observerCount(),
      }),
    });
  }
  return view;
}

// A public signal is one callable that reads its node. Its methods are these few functions,
// shared by every signal: they find the node through `this`, so they must be called on the
// signal (`count.peek()`). The read call and `set` are the exceptions: both are bound to the
// signal and can be passed around on their own.
const NODE = Symbol('joinbud.node');
const READONLY = Symbol('joinbud.readonly');
interface Bound<T> {
  [NODE]: Readable<T> & { set?(value: T): void };
  [READONLY]?: ReadonlySignal<T>;
}
// `this` is typed loosely here; the public interfaces declare the real receiver.
const nodeOf = <T>(signal: unknown) => (signal as Bound<T>)[NODE];
function peek<T>(this: unknown): T {
  return nodeOf<T>(this).peek();
}
function subscribe<T>(this: unknown, listener: (value: T) => void, options?: SubscribeOptions) {
  return nodeOf<T>(this).subscribe(listener, options);
}
function update<T>(this: unknown, updater: (value: T) => T) {
  changeAllowed();
  const node = nodeOf<T>(this) as Source<T>;
  node.set(updater(node.peek()));
}
function asReadonly<T>(this: unknown): ReadonlySignal<T> {
  const signal = this as Bound<T>;
  let view = signal[READONLY];
  if (!view) {
    view = readable(signal[NODE]);
    signal[READONLY] = view;
  }
  return view;
}

function readable<T>(node: Readable<T>): ReadonlySignal<T> {
  const view = (() => node.read()) as ReadonlySignal<T> & Bound<T>;
  view[NODE] = node;
  view.peek = peek;
  view.subscribe = subscribe;
  return inspectable(view, node);
}

function writable<T>(node: Readable<T> & { set(value: T): void }): WritableSignal<T> {
  const view = (() => node.read()) as WritableSignal<T> & Bound<T>;
  view[NODE] = node;
  view.peek = peek;
  view.subscribe = subscribe;
  // Bound per signal, unlike the other methods, so it can be handed to a callback as is:
  // `onChange={draft.set}`.
  view.set = (value) => node.set(value);
  view.update = update;
  view.asReadonly = asReadonly;
  return inspectable(view, node);
}

/**
 * Creates an independently owned synchronous value and its observation API.
 * @typeParam T - Type of the initial and subsequent values.
 * @param initial - Starting value, retained by reference.
 * @param options - Optional value equality policy.
 * @returns A callable writable signal.
 */
export function signal<T>(initial: T, options: SignalOptions<T> = {}): WritableSignal<T> {
  return writable(new Source(initial, options.equal));
}

/**
 * Cache a read-only derivation with dependencies discovered on each evaluation.
 * @typeParam T - Value produced by the computation.
 * @param derive - Synchronous pure function that reads the current dependencies.
 * @param options - Optional comparator for retaining equivalent results.
 * @returns A lazy read-only signal.
 */
export function computed<T>(derive: () => T, options: SignalOptions<T> = {}): ReadonlySignal<T> {
  return readable(new Computed(derive, options.equal));
}

/**
 * Last successful source snapshot and the effective value before a linked reset.
 * @typeParam S - Source value type.
 * @typeParam T - Linked signal value type.
 */
export interface LinkedPrevious<S, T> {
  /** Source snapshot used by the previous computation. */
  source: S;
  /** Value immediately before the source changed, including manual writes. */
  value: T;
}

/**
 * Configure a writable value that can be reset or preserved when its source changes.
 * @typeParam S - Value tracked to decide when to recompute.
 * @typeParam T - Value produced by a reset and accepted by manual writes.
 */
export interface LinkedSignalOptions<S, T> {
  /** Read the dependencies that determine when the value may reset. */
  source: () => S;
  /** Choose a value using the new source and, after initialization, the previous state. */
  computation: (source: S, previous: LinkedPrevious<S, T> | undefined) => T;
  /** Decide whether to retain the previous output reference after a write or reset. */
  equal?: (left: T, right: T) => boolean;
}

/**
 * Create a writable derived value whose manual updates persist until its source changes.
 * @typeParam S - Type read from the source.
 * @typeParam T - Writable derived value type.
 * @param options - Source, reset computation and output equality.
 * @returns A writable signal independent of its source's write API.
 */
export function linkedSignal<S, T>(options: LinkedSignalOptions<S, T>): WritableSignal<T> {
  const source = computed(options.source);
  let previous: LinkedPrevious<S, T> | undefined;
  let latest: { source: S } | undefined;
  const node = new Linked<T>(
    () => {
      const next = source();
      const value = untracked(() => options.computation(next, previous));
      latest = { source: next };
      return value;
    },
    options.equal,
    (value) => {
      if (latest) previous = { source: latest.source, value };
    },
  );
  return writable(node);
}

/**
 * Select a portion of a signal and publish only distinct projected values.
 * @typeParam S - Source value type.
 * @typeParam T - Selected value type.
 * @param source - Signal to project.
 * @param selector - Synchronous projection of the input.
 * @param equal - Comparator for selected values, defaulting to Object.is.
 * @returns A read-only selection.
 */
export function select<S, T>(
  source: ReadonlySignal<S>,
  selector: (value: S) => T,
  equal?: (a: T, b: T) => boolean,
): ReadonlySignal<T> {
  return computed(() => selector(source()), { equal });
}

type Sources<T> = { [K in keyof T]: ReadonlySignal<T[K]> };

/**
 * Combine a tuple of signals into one stable tuple snapshot.
 * @typeParam T - Tuple of values corresponding to the input signals.
 * @param sources - Signals in tuple order.
 * @returns A derived tuple of their latest values.
 */
export function combine<const T extends readonly unknown[]>(sources: Sources<T>): ReadonlySignal<T>;
/**
 * Project a tuple of signal values into one derived snapshot.
 * @typeParam T - Tuple of values corresponding to the input signals.
 * @typeParam R - Projection result type.
 * @param sources - Signals in tuple order.
 * @param projection - Synchronous projection of the values tuple.
 * @returns The projected signal.
 */
export function combine<const T extends readonly unknown[], R>(
  sources: Sources<T>,
  projection: (values: T) => R,
): ReadonlySignal<R>;
export function combine<const T extends readonly unknown[], R>(
  sources: Sources<T>,
  projection?: (values: T) => R,
): ReadonlySignal<T | R> {
  const snapshot = computed(() => sources.map((source) => source()) as unknown as T, {
    equal: (a, b) => a.length === b.length && a.every((value, i) => Object.is(value, b[i])),
  });
  return projection ? select(snapshot, projection) : snapshot;
}

/**
 * Collect named signals into one stable object snapshot.
 * @typeParam T - Record of values corresponding to the named inputs.
 * @param sources - Record of source signals, keyed by snapshot property.
 * @returns A read-only signal that retains its snapshot across equivalent values.
 */
export function mergeSignals<T extends Record<string, unknown>>(
  sources: Sources<T>,
): ReadonlySignal<T> {
  const keys = Object.keys(sources) as (keyof T)[];
  return computed(() => Object.fromEntries(keys.map((key) => [key, sources[key]()])) as T, {
    equal: (a, b) => keys.every((key) => Object.is(a[key], b[key])),
  });
}

// V8 keeps an object shape (its hidden class) only while some object has it. When the last
// signal of a shape is collected, every optimized function that embedded the shape is thrown
// away, and the next graph pays to warm up again. That happens whenever a whole graph dies
// at once: a finished server request, a test, an unmounted app. On Node it made the hot path
// 2 to 5 times slower after each full collection. Keeping one live instance of every node,
// observer and public signal shape stops it. JavaScriptCore is unaffected.
const shapes = signal(0);
shapes.subscribe(() => {});
computed(() => shapes()).subscribe(() => {});
linkedSignal({ source: shapes, computation: (value) => value }).subscribe(() => {});
