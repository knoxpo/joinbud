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

interface Dependency {
  label: string;
  version: number;
  refresh(): void;
  observe(notify: () => void): void;
  forget(notify: () => void): void;
}

let collector: Map<Dependency, number> | undefined;
let epoch = 0;
let depth = 0;
let settling = false;
let writeBarrier = 0;
interface Evaluation {
  node: Dependency;
  reads?: Map<Dependency, number>;
}
const evaluating: Evaluation[] = [];
const pending = new Set<() => void>();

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

function sync<T>(value: T): T {
  if (value != null && typeof (value as { then?: unknown }).then === 'function') {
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

// An unobserved computed retains its inputs for version checks, but inputs do
// not retain it. The first/last observer attaches/detaches reverse graph edges.
function tracking(invalidate: () => void) {
  let deps = new Map<Dependency, number>();
  let live = false;
  let initialized = false;
  return {
    live(next: boolean) {
      if (next === live) return;
      live = next;
      if (!live) {
        for (const dep of deps.keys()) dep.forget(invalidate);
        return;
      }
      // Inputs may have moved while no reverse edge existed (a write between a
      // render and its commit). Without this recheck the node reads as clean.
      // One batch covers the nested attachments so observers hear about it once.
      batch(() => {
        for (const dep of deps.keys()) dep.observe(invalidate);
        if (initialized && this.changed()) invalidate();
      });
    },
    changed() {
      if (!initialized) return true;
      for (const [dep, version] of deps) {
        dep.refresh();
        if (dep.version !== version) return true;
      }
      return false;
    },
    track<T>(read: () => T): T {
      const parent = collector;
      const before = epoch;
      const next = new Map<Dependency, number>();
      collector = next;
      try {
        return read();
      } finally {
        collector = parent;
        if (live) {
          for (const dep of deps.keys()) if (!next.has(dep)) dep.forget(invalidate);
          for (const dep of next.keys()) if (!deps.has(dep)) dep.observe(invalidate);
        }
        deps = next;
        initialized = true;
        // A first-time effect can write a newly read input before its reverse
        // edge is attached. Do not lose that change when publishing new edges.
        if (live && before !== epoch && this.changed()) batch(invalidate);
      }
    },
  };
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
  const tracker = tracking(() => {
    pending.add(deliver);
  });
  const value = tracker.track(() => pure(read));
  return {
    value,
    isCurrent: () => !tracker.changed(),
    subscribe(notify) {
      const registered = () => notify();
      subscribers.add(registered);
      tracker.live(true);
      return () => {
        subscribers.delete(registered);
        if (!subscribers.size) {
          tracker.live(false);
          pending.delete(deliver);
        }
      };
    },
  };
}

// Lifecycle owners enqueue their own work; explicit value subscribers deliver
// synchronously at the batch boundary. Both validate actual upstream changes.
export function createReaction(onInvalidate: () => void) {
  let disposed = false;
  const notify = () => {
    if (!disposed) onInvalidate();
  };
  const tracker = tracking(() => {
    pending.add(notify);
  });
  tracker.live(true);
  return {
    changed: tracker.changed,
    track: <T>(read: () => T) => tracker.track(read),
    dispose() {
      disposed = true;
      pending.delete(notify);
      tracker.live(false);
    },
  };
}

type State<T> = { ok: true; value: T } | { ok: false; error: unknown };

function cell<T>(
  initial: State<T> | undefined,
  derive: (() => T) | undefined,
  options: SignalOptions<T>,
  onValue?: (value: T) => void,
) {
  const equal = options.equal ?? Object.is;
  const equivalent = (a: T, b: T) => pure(() => untracked(() => equal(a, b)));
  const observers = new Set<() => void>();
  const label = derive?.name || 'computed';
  let state = initial;
  let checked = -1;
  let dirty = true;
  const invalidate = () => {
    if (dirty) return;
    dirty = true;
    for (const notify of observers) notify();
  };
  const tracker = tracking(invalidate);
  function accept(value: T) {
    if (state?.ok && equivalent(state.value, value)) {
      onValue?.(state.value);
      return false;
    }
    state = { ok: true, value };
    onValue?.(value);
    node.version++;
    return true;
  }
  const node = {
    label,
    version: 0,
    refresh() {
      if (!derive || checked === epoch || (observers.size && !dirty)) return;
      const start = evaluating.findIndex((entry) => entry.node === node);
      if (start >= 0) {
        // A dynamic cycle can disappear when an external branch condition changes.
        // Preserve the conditions already read, without installing cyclic edges.
        const cycle = evaluating.slice(start);
        const members = new Set(cycle.map((entry) => entry.node));
        for (const entry of cycle) {
          for (const [input, version] of entry.reads ?? []) {
            if (!members.has(input)) collector?.set(input, version);
          }
        }
        const path = [...cycle.map((entry) => entry.node.label), label];
        throw new Error(`Reactive dependency cycle: ${path.join(' -> ')}`);
      }
      const frame: Evaluation = { node };
      evaluating.push(frame);
      try {
        if (!state || tracker.changed()) {
          accept(
            pure(() =>
              tracker.track(() => {
                frame.reads = collector;
                return derive();
              }),
            ),
          );
        }
      } catch (error) {
        state = { ok: false, error };
        node.version++;
      } finally {
        evaluating.pop();
        checked = epoch;
        dirty = false;
      }
    },
    observe(notify: () => void) {
      observers.add(notify);
      tracker.live(true);
    },
    forget(notify: () => void) {
      observers.delete(notify);
      if (!observers.size) tracker.live(false);
    },
  };
  function read(): T {
    node.refresh();
    collector?.set(node, node.version);
    if (!state) throw new Error('Missing reactive value');
    if (!state.ok) throw state.error;
    return state.value;
  }
  const peek = () => untracked(read);
  function subscribe(listener: (value: T) => void, subscription: SubscribeOptions = {}) {
    let last: T;
    const reaction = createReaction(() => {
      if (!reaction.changed()) return;
      const value = reaction.track(read);
      if (!equivalent(last, value)) {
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
    return reaction.dispose;
  }
  const readonly = Object.assign(read, { peek, subscribe });
  function set(next: T) {
    changeAllowed();
    node.refresh();
    if (!accept(next)) return;
    epoch++;
    batch(() => {
      for (const notify of observers) notify();
    });
  }
  const writable = Object.assign(() => read(), {
    peek,
    subscribe,
    set,
    update(updater: (value: T) => T) {
      changeAllowed();
      set(updater(peek()));
    },
    asReadonly: () => readonly,
  });
  if ((import.meta as { env?: { JOINBUD_INSPECT?: boolean } }).env?.JOINBUD_INSPECT === true) {
    const info = {
      value: () => ({ kind: 'signal', revision: node.version, observers: observers.size }),
    };
    const key = Symbol.for('joinbud.inspect.v1');
    Object.defineProperty(readonly, key, info);
    Object.defineProperty(writable, key, info);
  }
  return { readonly, writable };
}

/**
 * Creates an independently owned synchronous value and its observation API.
 * @typeParam T - Type of the initial and subsequent values.
 * @param initial - Starting value, retained by reference.
 * @param options - Optional value equality policy.
 * @returns A callable writable signal.
 */
export function signal<T>(initial: T, options: SignalOptions<T> = {}): WritableSignal<T> {
  return cell({ ok: true, value: initial }, undefined, options).writable;
}

/**
 * Cache a read-only derivation with dependencies discovered on each evaluation.
 * @typeParam T - Value produced by the computation.
 * @param derive - Synchronous pure function that reads the current dependencies.
 * @param options - Optional comparator for retaining equivalent results.
 * @returns A lazy read-only signal.
 */
export function computed<T>(derive: () => T, options: SignalOptions<T> = {}): ReadonlySignal<T> {
  return cell(undefined, derive, options).readonly;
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
  return cell<T>(
    undefined,
    () => {
      const next = source();
      const value = untracked(() => options.computation(next, previous));
      latest = { source: next };
      return value;
    },
    options,
    (value) => {
      if (latest) previous = { source: latest.source, value };
    },
  ).writable;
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
