import { createReaction, untracked } from './graph.js';

// A callback may complete without a return statement or return a disposer.
// biome-ignore lint/suspicious/noConfusingVoidType: void accepts ordinary effect callbacks that return nothing.
type CleanupResult = void | (() => void);

/** Configures error delivery from a scope's scheduled effects. */
export interface ReactiveScopeOptions {
  /** Receives failures after unrelated jobs finish. Without a handler the error is reported to the
   * page's global error event, or logged where no document exists. It never ends the process. */
  onError?: (error: unknown) => void;
}

/** Owns restartable external work and final disposal callbacks. */
export interface ReactiveScope {
  /**
   * Runs synchronous code with this scope as the owner for new effects and watches.
   * @typeParam T - Callback return type.
   * @param callback - Work performed within the synchronous registration context.
   * @returns The result of the callback. Async continuations require explicit scope entry.
   */
  run<T>(callback: () => T): T;
  /**
   * Registers work that starts on activation and may return a matching cleanup.
   * @param start - Called once per active period and immediately for an already active scope.
   * @returns A function to remove the registration and clean up active work.
   */
  onActivate(start: () => CleanupResult): () => void;
  /**
   * Registers final cleanup in reverse registration order.
   * @param cleanup - Callback invoked once when the scope is disposed.
   * @returns A function to release the registration before disposal.
   */
  onDispose(cleanup: () => void): () => void;
  /** Starts registered work. Repeated calls while active have no effect. */
  activate(): void;
  /** Stops active work and allows a later activation to restart it. */
  deactivate(): void;
  /** Stops active work, invokes final cleanup, and closes the registration context. */
  dispose(): void;
}

/** Controls the first callback delivery for a watch in each active period. */
export interface WatchOptions {
  /** Deliver the first source snapshot with an undefined previous value. Defaults to false. */
  emitInitial?: boolean;
}

interface Registration {
  start: () => CleanupResult;
  stop?: () => void;
}

// A scheduled job carries its own queued flag so the queue is a plain array: no set hashing
// or copying on the hot invalidation path.
interface Job {
  run(): void;
  queued: boolean;
}

interface Scheduler {
  enqueue(job: Job): void;
  cancel(job: Job): void;
  flush(): void;
}

const schedulers = new WeakMap<ReactiveScope, Scheduler>();
let currentScope: ReactiveScope | undefined;

// An effect failure has no caller to return to. Rethrowing from a detached microtask is an
// unhandled rejection, which ends a server process, so report it without throwing.
function reportUnowned(error: unknown) {
  // This package compiles without DOM or host typings.
  const host = globalThis as {
    document?: unknown;
    reportError?: (error: unknown) => void;
    console?: { error(error: unknown): void };
  };
  if (host.document && host.reportError) host.reportError(error);
  else host.console?.error(error);
}

function failTogether(errors: unknown[]) {
  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) throw new AggregateError(errors, 'Reactive scope callbacks failed');
}

function runAll(callbacks: Iterable<() => void>) {
  const errors: unknown[] = [];
  for (const callback of callbacks) {
    try {
      untracked(callback);
    } catch (error) {
      errors.push(error);
    }
  }
  failTogether(errors);
}

function createScheduler(onError?: (error: unknown) => void): Scheduler {
  let queue: Job[] = [];
  let posted = false;
  let flushing = false;
  function flush() {
    if (flushing) return;
    flushing = true;
    const errors: unknown[] = [];
    try {
      for (let round = 0; queue.length; round++) {
        if (round === 100) {
          for (const job of queue) job.queued = false;
          queue = [];
          errors.push(new Error('Reactive effect loop exceeded 100 scheduling rounds'));
          break;
        }
        // Jobs queued while this round runs land in the next round.
        const jobs = queue;
        queue = [];
        for (const job of jobs) {
          // Cancelled since it was queued (or queued twice after a cancel): skip.
          if (!job.queued) continue;
          job.queued = false;
          try {
            job.run();
          } catch (error) {
            errors.push(error);
          }
        }
      }
    } finally {
      flushing = false;
    }
    failTogether(errors);
  }
  return {
    enqueue(job) {
      if (job.queued) return;
      job.queued = true;
      queue.push(job);
      if (posted || flushing) return;
      posted = true;
      void Promise.resolve().then(() => {
        posted = false;
        try {
          flush();
        } catch (error) {
          (onError ?? reportUnowned)(error);
        }
      });
    },
    cancel(job) {
      job.queued = false;
    },
    flush,
  };
}

/**
 * Creates an inactive scope. Activation and disposal belong to its creator.
 * @param options - Policy for reporting errors from scheduled work.
 * @returns An independent owner with a scope-local effect queue.
 */
export function createReactiveScope(options: ReactiveScopeOptions = {}): ReactiveScope {
  const registrations = new Set<Registration>();
  const finalizers = new Set<() => void>();
  let state: 'inactive' | 'active' | 'disposed' = 'inactive';
  function assertOpen() {
    if (state === 'disposed') throw new Error('Reactive scope has been disposed');
  }
  function start(entry: Registration) {
    const stop = untracked(entry.start);
    if (typeof stop !== 'function') return;
    if (state === 'active' && registrations.has(entry)) entry.stop = stop;
    else untracked(stop);
  }
  function stop(entry: Registration) {
    const cleanup = entry.stop;
    entry.stop = undefined;
    if (cleanup) untracked(cleanup);
  }
  function stopActive() {
    runAll([...registrations].reverse().map((entry) => () => stop(entry)));
  }
  const scope: ReactiveScope = {
    run(callback) {
      assertOpen();
      const previous = currentScope;
      currentScope = scope;
      try {
        return callback();
      } finally {
        currentScope = previous;
      }
    },
    onActivate(begin) {
      assertOpen();
      const entry = { start: begin };
      registrations.add(entry);
      try {
        if (state === 'active') start(entry);
      } catch (error) {
        registrations.delete(entry);
        throw error;
      }
      return () => {
        registrations.delete(entry);
        stop(entry);
      };
    },
    onDispose(cleanup) {
      assertOpen();
      const entry = () => cleanup();
      finalizers.add(entry);
      return () => {
        finalizers.delete(entry);
      };
    },
    activate() {
      assertOpen();
      if (state === 'active') return;
      state = 'active';
      try {
        for (const entry of [...registrations]) {
          if (state === 'active' && registrations.has(entry)) start(entry);
        }
      } catch (error) {
        const errors = [error];
        try {
          scope.deactivate();
        } catch (cleanupError) {
          errors.push(cleanupError);
        }
        failTogether(errors);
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
      const callbacks = [...finalizers].reverse();
      finalizers.clear();
      try {
        runAll([stopActive, ...callbacks]);
      } finally {
        registrations.clear();
      }
    },
  };
  if ((import.meta as { env?: { JOINBUD_INSPECT?: boolean } }).env?.JOINBUD_INSPECT === true) {
    Object.defineProperty(scope, Symbol.for('joinbud.inspect.v1'), {
      value: () => ({
        kind: 'scope',
        state,
        registrations: registrations.size,
        cleanups: [...registrations].filter((entry) => entry.stop).length,
        finalizers: finalizers.size,
      }),
    });
  }
  schedulers.set(scope, createScheduler(options.onError));
  return scope;
}

/**
 * Settles the scope's scheduled jobs immediately and reports accumulated failures to the caller.
 * @param scope - Owning scope whose queue should be drained.
 */
export function flushEffects(scope: ReactiveScope): void {
  const scheduler = schedulers.get(scope);
  if (!scheduler) throw new Error('Unknown reactive scope');
  scheduler.flush();
}

// One object per active period of an effect or watch: it is the scheduler's job, holds the
// reaction that tracks its reads and the cleanup from its last run. Subclasses decide what a
// run does; `replace` runs cleanup then the next start, reporting failures together.
abstract class OwnedJob implements Job {
  queued = false;
  protected readonly reaction: ReturnType<typeof createReaction>;
  private first = true;
  private alive = true;
  private cleanup: CleanupResult = undefined;

  constructor(scheduler: Scheduler) {
    this.reaction = createReaction(() => scheduler.enqueue(this), true);
    scheduler.enqueue(this);
  }

  run() {
    if (!this.alive || (!this.first && !this.reaction.changed())) return;
    this.first = false;
    this.perform();
  }

  /** One run: track inputs and call `replace` when the cleanup should turn over. */
  protected abstract perform(): void;
  /** Start the next active run and return its cleanup. */
  protected abstract begin(): CleanupResult;

  protected replace() {
    let errors: unknown[] | undefined;
    try {
      this.release();
    } catch (error) {
      errors = [error];
    }
    if (this.alive) {
      try {
        this.cleanup = this.begin();
        if (!this.alive) this.release();
      } catch (error) {
        errors = errors ? [...errors, error] : [error];
      }
    }
    if (errors) failTogether(errors);
  }

  private release() {
    const previous = this.cleanup;
    this.cleanup = undefined;
    if (previous) untracked(previous);
  }

  stop(scheduler: Scheduler) {
    this.alive = false;
    scheduler.cancel(this);
    this.reaction.dispose();
    this.release();
  }
}

class EffectJob extends OwnedJob {
  constructor(
    scheduler: Scheduler,
    private readonly callback: () => CleanupResult,
  ) {
    super(scheduler);
  }
  protected perform() {
    this.replace();
  }
  protected begin() {
    return this.reaction.track(this.callback);
  }
}

class WatchJob<T> extends OwnedJob {
  private delivered = false;
  private previous: T | undefined = undefined;
  private value: T | undefined = undefined;
  private before: T | undefined = undefined;
  constructor(
    scheduler: Scheduler,
    private readonly source: () => T,
    private readonly callback: (value: T, previous: T | undefined) => CleanupResult,
    private readonly emitInitial: boolean,
  ) {
    super(scheduler);
  }
  protected perform() {
    const value = this.reaction.track(this.source);
    const publish = this.delivered ? !Object.is(this.previous, value) : this.emitInitial;
    this.before = this.previous;
    this.previous = value;
    this.delivered = true;
    this.value = value;
    if (publish) this.replace();
  }
  protected begin() {
    return untracked(() => this.callback(this.value as T, this.before));
  }
}

function owned(create: (scheduler: Scheduler) => OwnedJob) {
  const owner = currentScope;
  if (!owner) throw new Error('Register reactive work inside scope.run()');
  const scheduler = schedulers.get(owner);
  if (!scheduler) throw new Error('Unknown reactive scope');
  return owner.onActivate(() => {
    const job = create(scheduler);
    return () => job.stop(scheduler);
  });
}

/**
 * Schedules tracked work in the current scope and cleans it up before a rerun or deactivation.
 * @param callback - Synchronous work that may return a cleanup function.
 * @returns An idempotent function that stops the effect.
 */
export function effect(callback: () => CleanupResult): () => void {
  return owned((scheduler) => new EffectJob(scheduler, callback));
}

/**
 * Observes explicit source reads. Reads inside the callback do not add dependencies.
 * @typeParam T - Snapshot returned by the source.
 * @param source - Synchronous reader of the values to observe.
 * @param callback - Receives the latest and previous snapshot and may return cleanup.
 * @param options - Initial delivery policy.
 * @returns An idempotent function to stop this watch.
 */
export function watch<T>(
  source: () => T,
  callback: (value: T, previous: T | undefined) => CleanupResult,
  options: WatchOptions = {},
): () => void {
  const emitInitial = options.emitInitial === true;
  return owned((scheduler) => new WatchJob(scheduler, source, callback, emitInitial));
}
