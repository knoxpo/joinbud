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
   * Reads without registering a dependency.
   * @returns The current value by reference.
   */
  peek(): T;
  /**
   * Registers an observer for subsequent changes.
   * @param listener - Receives each published value.
   * @param options - Controls synchronous initial delivery.
   * @returns An idempotent function that removes this subscription.
   */
  subscribe(listener: (value: T) => void, options?: SubscribeOptions): () => void;
}

/**
 * Adds value replacement and updates to a readable signal.
 * @typeParam T - Stored value type.
 */
export interface WritableSignal<T> extends ReadonlySignal<T> {
  /**
   * Publishes a replacement when the equality comparator detects a change.
   * @param value - Candidate replacement.
   */
  set(value: T): void;
  /**
   * Applies a synchronous update to the current value.
   * @param updater - Computes a replacement from the last accepted value.
   */
  update(updater: (value: T) => T): void;
  /**
   * Returns a stable read-only view of this signal.
   * @returns A callable view sharing the underlying value and subscriptions.
   */
  asReadonly(): ReadonlySignal<T>;
}

let collector: Tracker | undefined;
let epoch = 0;
let depth = 0;
let settling = false;
let writeBarrier = 0;
const evaluating: Cell<unknown>[] = [];
const pending = new Set<() => void>();
const NONE: never[] = [];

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
        try {
          untracked(job);
        } catch (error) {
          errors.push(error);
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

function pure<T>(read: () => T): T {
  writeBarrier++;
  try {
    return sync(read());
  } finally {
    writeBarrier--;
  }
}

function changeAllowed() {
  if (writeBarrier) throw new Error('Signal write during a computation or comparison');
}

// Owns one consumer's dependency list. An unobserved consumer retains its inputs for
// version checks, but inputs do not retain it. The first/last observer attaches/detaches
// the reverse edges.
//
// Inputs are kept in read order. An evaluation that reads the same inputs in the same
// order only refreshes versions in place; `fresh` is allocated when the order diverges.
abstract class Tracker {
  deps: Cell<unknown>[] = NONE;
  versions: number[] = NONE;
  attached = false;
  initialized = false;
  private cursor = 0;
  private fresh: Map<Cell<unknown>, number> | undefined;

  /** An input changed, or may have. */
  abstract invalidated(): void;

  record(dep: Cell<unknown>, version: number) {
    let fresh = this.fresh;
    if (!fresh) {
      const deps = this.deps;
      const at = this.cursor;
      if (deps[at] === dep) {
        this.versions[at] = version;
        this.cursor = at + 1;
        return;
      }
      // A repeated read keeps the list as it is. Short lists are scanned; a long one
      // falls through to the map, which also keeps each input once.
      if (at <= 8) {
        for (let i = at - 1; i >= 0; i--) {
          if (deps[i] === dep) {
            this.versions[i] = version;
            return;
          }
        }
      }
      fresh = new Map();
      for (let i = 0; i < at; i++) fresh.set(deps[i], this.versions[i]);
      this.fresh = fresh;
    }
    fresh.set(dep, version);
  }

  /** Inputs read so far by an evaluation that is still running. */
  eachRead(visit: (dep: Cell<unknown>, version: number) => void) {
    if (this.fresh) for (const [dep, version] of this.fresh) visit(dep, version);
    else for (let i = 0; i < this.cursor; i++) visit(this.deps[i], this.versions[i]);
  }

  start() {
    collector = this;
    this.cursor = 0;
    this.fresh = undefined;
  }

  finish(parent: Tracker | undefined, before: number) {
    collector = parent;
    const fresh = this.fresh;
    const old = this.deps;
    if (fresh) {
      this.fresh = undefined;
      this.deps = [...fresh.keys()];
      this.versions = [...fresh.values()];
      if (this.attached) {
        for (const dep of old) if (!fresh.has(dep)) dep.forget(this);
        for (let i = this.cursor; i < this.deps.length; i++) this.deps[i].observe(this);
      }
    } else if (this.cursor < old.length) {
      if (this.attached) for (let i = this.cursor; i < old.length; i++) old[i].forget(this);
      old.length = this.cursor;
      this.versions.length = this.cursor;
    }
    this.initialized = true;
    // A first-time effect can write a newly read input before its reverse
    // edge is attached. Do not lose that change when publishing new edges.
    if (this.attached && before !== epoch && this.changed()) {
      depth++;
      try {
        this.invalidated();
      } finally {
        leave();
      }
    }
  }

  changed(): boolean {
    if (!this.initialized) return true;
    const deps = this.deps;
    const versions = this.versions;
    for (let i = 0; i < deps.length; i++) {
      const dep = deps[i];
      dep.refresh();
      if (dep.version !== versions[i]) return true;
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

  attach(next: boolean) {
    if (next === this.attached) return;
    this.attached = next;
    const deps = this.deps;
    if (!next) {
      for (let i = 0; i < deps.length; i++) deps[i].forget(this);
      return;
    }
    if (!deps.length) return;
    // Inputs may have moved while no reverse edge existed (a write between a
    // render and its commit). Without this recheck the node reads as clean.
    // One boundary covers the nested attachments so observers hear about it once.
    depth++;
    try {
      for (let i = 0; i < deps.length; i++) deps[i].observe(this);
      if (this.initialized && this.changed()) this.invalidated();
    } finally {
      leave();
    }
  }
}

// Queues one job when an input changes. Lifecycle owners enqueue their own work;
// explicit value subscribers deliver synchronously at the batch boundary. Both
// validate actual upstream changes.
class Watcher extends Tracker {
  constructor(readonly job: () => void) {
    super();
  }
  invalidated() {
    pending.add(this.job);
  }
}

class Reaction extends Watcher {
  private disposed = false;
  constructor(onInvalidate: () => void) {
    super(() => {
      if (!this.disposed) onInvalidate();
    });
    this.attach(true);
  }
  dispose() {
    this.disposed = true;
    pending.delete(this.job);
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
  const subscribers = new Set<() => void>();
  const deliver = () => {
    for (const callback of [...subscribers]) callback();
  };
  const watcher = new Watcher(deliver);
  const value = watcher.track(() => pure(read));
  return {
    value,
    isCurrent: () => !watcher.changed(),
    subscribe(notify) {
      const registered = () => notify();
      subscribers.add(registered);
      watcher.attach(true);
      return () => {
        subscribers.delete(registered);
        if (!subscribers.size) {
          watcher.attach(false);
          pending.delete(deliver);
        }
      };
    },
  };
}

export function createReaction(onInvalidate: () => void) {
  return new Reaction(onInvalidate);
}

const EMPTY = 0;
const VALUE = 1;
const FAILED = 2;

// One node for writable sources, computed values and linked signals. A source has no
// `derive` and never tracks, so its inherited dependency list stays empty.
class Cell<T> extends Tracker {
  version = 0;
  private state: typeof EMPTY | typeof VALUE | typeof FAILED = EMPTY;
  private value: unknown;
  private observers: Set<Tracker> | undefined;
  private checked = -1;
  private dirty = true;
  private computing = false;
  private deriving = false;
  private view: ReadonlySignal<T> | undefined;
  readonly label: string;

  constructor(
    private readonly derive: (() => T) | undefined,
    private readonly equal: ((left: T, right: T) => boolean) | undefined,
    private readonly onValue: ((value: T) => void) | undefined,
  ) {
    super();
    this.label = derive?.name || 'computed';
  }

  static source<T>(initial: T, equal: ((left: T, right: T) => boolean) | undefined) {
    const cell = new Cell<T>(undefined, equal, undefined);
    cell.state = VALUE;
    cell.value = initial;
    return cell;
  }

  private equivalent(left: T, right: T): boolean {
    const equal = this.equal;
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

  private accept(value: T) {
    if (this.state === VALUE && this.equivalent(this.value as T, value)) {
      this.onValue?.(this.value as T);
      return false;
    }
    this.state = VALUE;
    this.value = value;
    this.onValue?.(value);
    this.version++;
    return true;
  }

  invalidated() {
    if (this.dirty) return;
    this.dirty = true;
    this.publish();
  }

  private publish() {
    const observers = this.observers;
    if (observers) for (const observer of observers) observer.invalidated();
  }

  refresh() {
    const derive = this.derive;
    if (!derive || this.checked === epoch || (!this.dirty && this.observers?.size)) return;
    if (this.computing) this.cycle();
    this.computing = true;
    evaluating.push(this as Cell<unknown>);
    try {
      if (this.state === EMPTY || this.changed()) {
        const parent = collector;
        const before = epoch;
        let value: T;
        this.start();
        this.deriving = true;
        writeBarrier++;
        try {
          value = sync(derive());
        } finally {
          writeBarrier--;
          this.deriving = false;
          this.finish(parent, before);
        }
        this.accept(value);
      }
    } catch (error) {
      this.state = FAILED;
      this.value = error;
      this.version++;
    } finally {
      evaluating.pop();
      this.computing = false;
      this.checked = epoch;
      this.dirty = false;
    }
  }

  // A dynamic cycle can disappear when an external branch condition changes.
  // Preserve the conditions already read, without installing cyclic edges.
  private cycle(): never {
    const members = evaluating.slice(evaluating.indexOf(this as Cell<unknown>));
    const inside = new Set(members);
    const reader = collector;
    if (reader) {
      for (const member of members) {
        if (!member.deriving || member === reader) continue;
        member.eachRead((input, version) => {
          if (!inside.has(input)) reader.record(input, version);
        });
      }
    }
    const path = [...members.map((member) => member.label), this.label];
    throw new Error(`Reactive dependency cycle: ${path.join(' -> ')}`);
  }

  observe(observer: Tracker) {
    this.observers ??= new Set();
    this.observers.add(observer);
    this.attach(true);
  }

  forget(observer: Tracker) {
    const observers = this.observers;
    if (!observers) return;
    observers.delete(observer);
    if (!observers.size) this.attach(false);
  }

  read(): T {
    if (this.derive) this.refresh();
    collector?.record(this as Cell<unknown>, this.version);
    if (this.state === VALUE) return this.value as T;
    if (this.state === FAILED) throw this.value;
    throw new Error('Missing reactive value');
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

  set(next: T) {
    changeAllowed();
    if (this.derive) this.refresh();
    if (!this.accept(next)) return;
    epoch++;
    if (!this.observers?.size) return;
    depth++;
    try {
      this.publish();
    } finally {
      leave();
    }
  }

  update(updater: (value: T) => T) {
    changeAllowed();
    this.set(updater(this.peek()));
  }

  subscribe(listener: (value: T) => void, subscription: SubscribeOptions = {}) {
    let last: T;
    const read = () => this.read();
    const reaction = new Reaction(() => {
      if (!reaction.changed()) return;
      const value = reaction.track(read);
      if (!this.equivalent(last, value)) {
        last = value;
        listener(value);
      }
    });
    try {
      last = reaction.track(read);
      if (subscription.emitInitial) untracked(() => listener(last));
    } catch (error) {
      reaction.dispose();
      throw error;
    }
    return () => reaction.dispose();
  }

  private inspectable<S extends object>(target: S): S {
    if ((import.meta as { env?: { JOINBUD_INSPECT?: boolean } }).env?.JOINBUD_INSPECT === true) {
      Object.defineProperty(target, Symbol.for('joinbud.inspect.v1'), {
        value: () => ({
          kind: 'signal',
          revision: this.version,
          observers: this.observers?.size ?? 0,
        }),
      });
    }
    return target;
  }

  readonly(): ReadonlySignal<T> {
    if (this.view) return this.view;
    const view = (() => this.read()) as ReadonlySignal<T>;
    view.peek = () => this.peek();
    view.subscribe = (listener, options) => this.subscribe(listener, options);
    this.view = this.inspectable(view);
    return view;
  }

  writable(): WritableSignal<T> {
    const view = (() => this.read()) as WritableSignal<T>;
    view.peek = () => this.peek();
    view.subscribe = (listener, options) => this.subscribe(listener, options);
    view.set = (value) => this.set(value);
    view.update = (updater) => this.update(updater);
    view.asReadonly = () => this.readonly();
    return this.inspectable(view);
  }
}

/**
 * Creates an independently owned synchronous value and its observation API.
 * @typeParam T - Type of the initial and subsequent values.
 * @param initial - Starting value, retained by reference.
 * @param options - Optional value equality policy.
 * @returns A callable writable signal.
 */
export function signal<T>(initial: T, options: SignalOptions<T> = {}): WritableSignal<T> {
  return Cell.source(initial, options.equal).writable();
}

/**
 * Cache a read-only derivation with dependencies discovered on each evaluation.
 * @typeParam T - Value produced by the computation.
 * @param derive - Synchronous pure function that reads the current dependencies.
 * @param options - Optional comparator for retaining equivalent results.
 * @returns A lazy read-only signal.
 */
export function computed<T>(derive: () => T, options: SignalOptions<T> = {}): ReadonlySignal<T> {
  return new Cell(derive, options.equal, undefined).readonly();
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
  return new Cell<T>(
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
  ).writable();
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
