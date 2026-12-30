import { Reaction, untracked } from './graph.js';
import type { HostAbortSignal } from './resource.js';

// biome-ignore lint/suspicious/noConfusingVoidType: void accepts callbacks that return nothing.
type CleanupResult = void | (() => void);

/** Ownership and scheduling policy of a scope. */
export interface ReactiveScopeOptions {
  /** Disposing the parent disposes this scope. */
  parent?: ReactiveScope;
  /** Receives effect failures after unrelated effects have run. Defaults to `console.error`. */
  onError?: (error: unknown) => void;
  /** Requests a later `flush()`. Defaults to a promise microtask. */
  schedule?: (flush: () => void) => void;
}

/** Owns effects, watches and cleanup for one feature, request or application root. */
export interface ReactiveScope {
  /**
   * Run synchronous code with this scope as the owner of new effects and watches.
   * @typeParam T - Callback result.
   * @param callback - Synchronous code to run.
   * @returns The callback result.
   */
  run<T>(callback: () => T): T;
  /**
   * Register work that starts on activation and may return its cleanup.
   * @param start - Starts the work; may return its cleanup.
   * @returns Removes the registration and cleans up active work.
   */
  onActivate(start: () => CleanupResult): () => void;
  /**
   * Register final cleanup, run once in reverse order on dispose.
   * @param cleanup - Runs on dispose.
   * @returns Removes the registration.
   */
  onDispose(cleanup: () => void): () => void;
  /** Start registered work. No effect while already active. */
  activate(): void;
  /** Stop active work; a later activation restarts it. */
  deactivate(): void;
  /** Stop active work, run final cleanup and refuse further registration. */
  dispose(): void;
}

/** Controls the first delivery of a watch in each active period. */
export interface WatchOptions {
  /** Deliver the first value with an undefined previous value. Defaults to false. */
  emitInitial?: boolean;
}

interface Task {
  queued: boolean;
  run(): void;
}
// Work a scope starts on activation and stops on deactivation. An object rather than a pair
// of closures, so an effect costs one registration and one job.
interface Entry {
  start(): void;
  stop(): void;
}
interface Scheduler {
  enqueue(job: Task): void;
  flush(): void;
}
interface Owner {
  scheduler: Scheduler;
  adopt(entry: Entry): () => void;
  finally(cleanup: () => void): void;
}

const owners = new WeakMap<ReactiveScope, Owner>();
// The scope running `scope.run()` and its internals, set together.
let current: Owner | undefined;

function fail(errors: unknown[]): void {
  if (errors.length === 1) throw errors[0];
  if (errors.length) throw new AggregateError(errors, 'Reactive scope callbacks failed');
}

function runAll(callbacks: Iterable<() => void>): void {
  const errors: unknown[] = [];
  for (const callback of callbacks) {
    try {
      callback();
    } catch (error) {
      errors.push(error);
    }
  }
  fail(errors);
}

function report(error: unknown): void {
  (globalThis as { console?: { error(error: unknown): void } }).console?.error(error);
}

// The public `onActivate` form: a start callback that may return its cleanup.
class CallbackEntry implements Entry {
  private cleanup: (() => void) | undefined = undefined;
  private readonly begin: () => CleanupResult;
  constructor(begin: () => CleanupResult) {
    this.begin = begin;
  }
  start(): void {
    const cleanup = untracked(this.begin);
    if (typeof cleanup === 'function') this.cleanup = cleanup;
  }
  stop(): void {
    const cleanup = this.cleanup;
    this.cleanup = undefined;
    if (cleanup) untracked(cleanup);
  }
}

function createScheduler(options: ReactiveScopeOptions): Scheduler {
  const post = options.schedule ?? ((flush) => void Promise.resolve().then(flush));
  const onError = options.onError ?? report;
  // A queue with its own count; see `pending` in graph.ts for why it is never truncated.
  const queue: (Task | undefined)[] = [];
  let size = 0;
  let posted = false;
  let flushing = false;
  function flush() {
    if (flushing || !size) return;
    flushing = true;
    let errors: unknown[] | undefined;
    // Jobs queued by a run are appended and run in a later round of this same loop.
    let end = size;
    let round = 0;
    for (let at = 0; at < size; at++) {
      if (at === end) {
        end = size;
        if (++round === 100) {
          for (; at < end; at++) {
            (queue[at] as Task).queued = false;
            queue[at] = undefined;
          }
          errors ??= [];
          errors.push(new Error('Reactive effect loop exceeded 100 scheduling rounds'));
          break;
        }
      }
      const job = queue[at] as Task;
      queue[at] = undefined;
      // Stopped since it was queued.
      if (!job.queued) continue;
      job.queued = false;
      try {
        job.run();
      } catch (error) {
        errors ??= [];
        errors.push(error);
      }
    }
    size = 0;
    flushing = false;
    if (errors) fail(errors);
  }
  const posting = () => {
    posted = false;
    try {
      flush();
    } catch (error) {
      onError(error);
    }
  };
  return {
    enqueue(job) {
      if (job.queued) return;
      job.queued = true;
      queue[size++] = job;
      if (posted || flushing) return;
      posted = true;
      post(posting);
    },
    flush,
  };
}

/**
 * Create an inactive scope. Its creator activates and disposes it.
 * @param options - Parent, error and scheduling policy.
 * @returns The scope.
 */
export function createReactiveScope(options: ReactiveScopeOptions = {}): ReactiveScope {
  const entries = new Set<Entry>();
  const finalizers = new Set<() => void>();
  let state: 'inactive' | 'active' | 'disposed' = 'inactive';
  function open() {
    if (state === 'disposed') throw new Error('Reactive scope has been disposed');
  }
  function start(entry: Entry) {
    entry.start();
    // Its own start may have removed it or stopped the scope.
    if (state !== 'active' || !entries.has(entry)) entry.stop();
  }
  const stopActive = () => runAll([...entries].reverse().map((entry) => () => entry.stop()));
  const self: Owner = {
    scheduler: createScheduler(options),
    adopt(entry) {
      open();
      entries.add(entry);
      try {
        if (state === 'active') start(entry);
      } catch (error) {
        entries.delete(entry);
        throw error;
      }
      return () => {
        entries.delete(entry);
        entry.stop();
      };
    },
    finally: (cleanup) => void scope.onDispose(cleanup),
  };
  const scope: ReactiveScope = {
    run(callback) {
      open();
      const previous = current;
      current = self;
      try {
        return callback();
      } finally {
        current = previous;
      }
    },
    onActivate: (begin) => self.adopt(new CallbackEntry(begin)),
    onDispose(cleanup) {
      open();
      const entry = () => untracked(cleanup);
      finalizers.add(entry);
      return () => void finalizers.delete(entry);
    },
    activate() {
      open();
      if (state === 'active') return;
      state = 'active';
      try {
        for (const entry of [...entries])
          if (state === 'active' && entries.has(entry)) start(entry);
      } catch (error) {
        const errors = [error];
        try {
          scope.deactivate();
        } catch (cleanupError) {
          errors.push(cleanupError);
        }
        fail(errors);
      }
    },
    deactivate() {
      if (state !== 'active') return;
      state = 'inactive';
      stopActive();
    },
    dispose() {
      if (state === 'disposed') return;
      state = 'disposed';
      detach?.();
      const callbacks = [...finalizers].reverse();
      finalizers.clear();
      try {
        runAll([stopActive, ...callbacks]);
      } finally {
        entries.clear();
      }
    },
  };
  const detach = options.parent?.onDispose(scope.dispose);
  owners.set(scope, self);
  // Development instrumentation read by `@joinbud/devtools`' `inspectRuntime`.
  if ((import.meta as { env?: { JOINBUD_INSPECT?: boolean } }).env?.JOINBUD_INSPECT === true) {
    Object.defineProperty(scope, Symbol.for('joinbud.inspect.v1'), {
      value: () => ({
        kind: 'scope',
        state,
        registrations: entries.size,
        cleanups: [...entries].filter((entry) => (entry as { hasCleanup?: boolean }).hasCleanup)
          .length,
        finalizers: finalizers.size,
      }),
    });
  }
  return scope;
}

/**
 * Tie `cleanup` to the scope running `scope.run()`, if there is one. Internal: how collection
 * operators get an owner without the caller passing a scope.
 * @returns Whether an owner took it.
 */
export function owned(cleanup: () => void): boolean {
  current?.finally(cleanup);
  return current !== undefined;
}

/**
 * Run a scope's queued effects and watches now. Deterministic alternative to awaiting.
 * @param scope - Scope whose queue to drain.
 */
export function flushEffects(scope: ReactiveScope): void {
  const found = owners.get(scope);
  if (!found) throw new Error('Unknown reactive scope');
  found.scheduler.flush();
}

// An effect or watch: at once the scope's registration, the scheduler's job and the reaction
// that tracks its reads, so creating one allocates one object. `start` opens an active
// period, `stop` ends it; `begin` does the work and returns the cleanup.
abstract class Job extends Reaction implements Entry {
  queued = false;
  private first = true;
  private cleanup: CleanupResult = undefined;
  private readonly scheduler: Scheduler;
  constructor(scheduler: Scheduler) {
    super(Job.invalidated);
    this.scheduler = scheduler;
    // Not live until its scope starts it.
    this.dispose();
  }
  private static invalidated(this: void, reaction: Reaction) {
    (reaction as Job).scheduler.enqueue(reaction as Job);
  }
  start(): void {
    this.revive();
    this.first = true;
    this.scheduler.enqueue(this);
  }
  run(): void {
    if (!this.live || (!this.first && !this.changed())) return;
    this.first = false;
    this.perform();
  }
  protected abstract perform(): void;
  protected abstract begin(): CleanupResult;
  protected replace(): void {
    let errors: unknown[] | undefined;
    if (this.cleanup) {
      try {
        this.release();
      } catch (error) {
        errors = [error];
      }
    }
    if (this.live) {
      try {
        this.cleanup = this.begin();
        if (!this.live) this.release();
      } catch (error) {
        errors ??= [];
        errors.push(error);
      }
    }
    if (errors) fail(errors);
  }
  /** Whether its last run left a cleanup to call. Read by development inspection. */
  get hasCleanup(): boolean {
    return this.cleanup !== undefined;
  }
  private release(): void {
    const previous = this.cleanup;
    this.cleanup = undefined;
    if (previous) untracked(previous);
  }
  stop(): void {
    this.queued = false;
    this.dispose();
    this.release();
  }
}

class EffectJob extends Job {
  private readonly callback: () => CleanupResult;
  constructor(scheduler: Scheduler, callback: () => CleanupResult) {
    super(scheduler);
    this.callback = callback;
  }
  protected perform() {
    this.replace();
  }
  protected begin() {
    return this.track(this.callback);
  }
}

class WatchJob<T> extends Job {
  private delivered = false;
  private value: T | undefined = undefined;
  private before: T | undefined = undefined;
  private readonly deliver = () => this.callback(this.value as T, this.before);
  private readonly source: () => T;
  private readonly callback: (value: T, previous: T | undefined) => CleanupResult;
  private readonly emitInitial: boolean;
  constructor(
    scheduler: Scheduler,
    source: () => T,
    callback: (value: T, previous: T | undefined) => CleanupResult,
    emitInitial: boolean,
  ) {
    super(scheduler);
    this.source = source;
    this.callback = callback;
    this.emitInitial = emitInitial;
  }
  override start(): void {
    // Each active period delivers from scratch.
    this.delivered = false;
    this.value = this.before = undefined;
    super.start();
  }
  protected perform() {
    const value = this.track(this.source);
    const publish = this.delivered ? !Object.is(this.value, value) : this.emitInitial;
    this.before = this.value;
    this.value = value;
    this.delivered = true;
    if (publish) this.replace();
  }
  protected begin() {
    return untracked(this.deliver);
  }
}

function owner(kind: string): Owner {
  if (!current) throw new Error(`${kind} must be created inside scope.run()`);
  return current;
}

/**
 * Run a callback and again after any signal it read changes.
 * Runs are deduplicated and delivered by the owning scope's scheduler.
 * @param callback - Synchronous work; may return a cleanup run before the next run and on stop.
 * @returns Stops the effect.
 */
export function effect(callback: () => CleanupResult): () => void {
  const scope = owner('effect');
  return scope.adopt(new EffectJob(scope.scheduler, callback));
}

/**
 * Observe an explicit source; the callback's own reads are not tracked.
 * @typeParam T - Source value.
 * @param source - Tracked read.
 * @param callback - Receives the new and previous value; may return a cleanup.
 * @param options - First-delivery policy.
 * @returns Stops the watch.
 */
export function watch<T>(
  source: () => T,
  callback: (value: T, previous: T | undefined) => CleanupResult,
  options: WatchOptions = {},
): () => void {
  const scope = owner('watch');
  return scope.adopt(new WatchJob(scope.scheduler, source, callback, options.emitInitial === true));
}

/** Anything events can be listened for on: a window, document, element, socket or native host. */
export interface HostEventTarget {
  /**
   * Start calling `listener` for events named `type`.
   * @param type - Event name.
   * @param listener - Called with each event.
   * @param options - The host's listener options.
   */
  // biome-ignore lint/suspicious/noExplicitAny: each host has its own event type.
  addEventListener(type: string, listener: (event: any) => void, options?: object): void;
  /**
   * Stop calling `listener`.
   * @param type - Event name.
   * @param listener - The function to remove.
   * @param options - The host's listener options.
   */
  // biome-ignore lint/suspicious/noExplicitAny: each host has its own event type.
  removeEventListener(type: string, listener: (event: any) => void, options?: object): void;
}

/**
 * Where a host listener attaches: the running host's `window` or `document` by name, a target,
 * or a function (a signal, for example) returning the target or nothing.
 */
export type HostListenerTarget =
  | 'window'
  | 'document'
  | HostEventTarget
  | (() => HostEventTarget | null | undefined);

/** Options passed on to the host's `addEventListener`. */
export interface HostListenerOptions {
  /** Listen while the event travels down to its target. */
  capture?: boolean;
  /** Stop after one event. A listener that attaches again hears one more. */
  once?: boolean;
  /** Promise not to call `preventDefault`. */
  passive?: boolean;
  /** Stop when this signal aborts. */
  signal?: HostAbortSignal;
}

type HostOf<T> = T extends 'window' | 'document'
  ? typeof globalThis extends Record<T, infer H>
    ? H
    : HostEventTarget
  : T extends () => infer R
    ? NonNullable<R>
    : T;

/**
 * The event a target delivers for a name, read from the target's own `on<name>` property.
 * A name without one, such as `focusin`, gives `any`: annotate the handler's parameter.
 * @typeParam T - Listener target.
 * @typeParam K - Event name.
 */
export type HostEventOf<T, K extends string> =
  HostOf<T> extends { [P in `on${K}`]: infer H }
    ? // biome-ignore lint/suspicious/noExplicitAny: matches any handler property.
      NonNullable<H> extends (this: any, event: infer E, ...rest: any[]) => unknown
      ? Exclude<E, string>
      : // biome-ignore lint/suspicious/noExplicitAny: unknown event name.
        any
    : // biome-ignore lint/suspicious/noExplicitAny: unknown event name.
      any;

/**
 * Listen for a host event while the owning scope is active.
 *
 * Attaches when the scope's scheduler runs, like an effect, and detaches when the scope stops.
 * A function target is tracked: when a signal it read changes, the listener moves to the new
 * target. While there is no target (on a server, or before an element exists) nothing attaches.
 * @typeParam T - Listener target.
 * @typeParam K - Event name.
 * @param target - `'window'`, `'document'`, a target, or a function returning one or nothing.
 * @param type - Event name.
 * @param handler - Receives each event. Its reads are not tracked.
 * @param options - Passed to the host's `addEventListener`.
 * @returns Stops listening.
 */
export function hostListener<T extends HostListenerTarget, K extends string>(
  target: T,
  type: K,
  handler: (event: HostEventOf<T, K>) => void,
  options?: HostListenerOptions,
): () => void {
  const scope = owner('hostListener');
  const attach = () => {
    const host =
      typeof target === 'string'
        ? (globalThis as { [name: string]: unknown })[target]
        : typeof target === 'function'
          ? target()
          : target;
    if (!host) return;
    const found = host as HostEventTarget;
    // Its own function: a host ignores a second registration of the same one.
    const listener = (event: HostEventOf<T, K>) => handler(event);
    found.addEventListener(type, listener, options);
    return () => found.removeEventListener(type, listener, options);
  };
  return scope.adopt(new EffectJob(scope.scheduler, attach));
}

// See the note at the end of graph.ts: one permanent, never run instance of each class here
// keeps V8's hidden classes when every real scope has been collected. Its schedule does
// nothing, so importing this module queues no microtask.
const anchor = createReactiveScope({ schedule() {} });
anchor.activate();
anchor.onActivate(() => {});
anchor.run(() => {
  effect(() => {});
  watch(
    () => 0,
    () => {},
  );
});
(owner as { anchor?: unknown }).anchor = anchor;
