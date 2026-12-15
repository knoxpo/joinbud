import { batch, computed, type ReactiveScope, type ReadonlySignal, signal } from '@joinbud/signals';

/** Structural observer compatible with RxJS-style subscriptions.
 * @typeParam T - Emitted value. */
export interface Observer<T> {
  /** Receive a single emitted value.
   * @param value - Next stream value. */
  next(value: T): void;
  /** Receive a terminal failure.
   * @param error - Stream failure. */
  error?(error: unknown): void;
  /** Receive a terminal completion notification. */
  complete?(): void;
}
/** Cancellable subscription. */
export interface Subscription {
  /** Idempotently stop receiving notifications. */ unsubscribe(): void;
}
/** Structural observable with explicit ownership of each subscription.
 * @typeParam T - Stream value type. */
export interface Observable<T> {
  /** Register for values and terminal notifications.
   * @param observer - Subscriber callbacks.
   * @returns An idempotent release handle. */ subscribe(observer: Observer<T>): Subscription;
}
/** Last emitted value with a separately observable terminal state.
 * @typeParam T - Stream value type. */
export interface ObservableSignal<T> extends ReadonlySignal<T> {
  /** Stream lifecycle for the current owner activation. */
  status: ReadonlySignal<'idle' | 'active' | 'complete' | 'error' | 'disposed'>;
  /** Terminal error for the current activation. */
  error: ReadonlySignal<unknown>;
}
/** Control the signal's initial snapshot and observable subscription lifetime.
 * @typeParam T - Value type. */
export interface ToSignalOptions<T> {
  /** Snapshot before the first emission. */
  initialValue: T;
  /** Explicit lifetime for starting, stopping and releasing the subscription. */
  owner: ReactiveScope;
}
/** Couple a signal-backed stream to a restartable lifetime. */
export interface ToObservableOptions {
  /** Inactive owners pause emission; final disposal completes open subscriptions. */
  owner: ReactiveScope;
}
/** Subscribe on activation and retain the last accepted value on completion or error.
 * @typeParam T - Stream value type.
 * @param observable - Structural observable source.
 * @param options - Initial value and restartable owner.
 * @returns A read-only signal with lifecycle and failure information. */
export function toSignal<T>(
  observable: Observable<T>,
  options: ToSignalOptions<T>,
): ObservableSignal<T> {
  const value = signal(options.initialValue),
    status = signal<'idle' | 'active' | 'complete' | 'error' | 'disposed'>('idle'),
    error = signal<unknown>(undefined);
  let disposed = false;
  options.owner.onActivate(() => {
    let open = true;
    batch(() => {
      status.set('active');
      error.set(undefined);
    });
    let subscription: Subscription | undefined;
    const fail = (cause: unknown) => {
      if (!open) return;
      open = false;
      batch(() => {
        error.set(cause);
        status.set('error');
      });
    };
    try {
      subscription = observable.subscribe({
        next: (v) => {
          if (open) value.set(v);
        },
        error: fail,
        complete: () => {
          if (open) {
            open = false;
            status.set('complete');
          }
        },
      });
    } catch (cause) {
      fail(cause);
    }
    return () => {
      open = false;
      try {
        subscription?.unsubscribe();
      } finally {
        if (!disposed) status.set('idle');
      }
    };
  });
  options.owner.onDispose(() => {
    disposed = true;
    status.set('disposed');
  });
  return Object.assign(() => value(), {
    peek: () => value.peek(),
    subscribe: (...args: Parameters<typeof value.subscribe>) => value.subscribe(...args),
    status: status.asReadonly(),
    error: error.asReadonly(),
  });
}
/** Emit the current snapshot on each owner activation and settled signal updates afterwards.
 * @typeParam T - Signal value type.
 * @param source - The signal to observe.
 * @param options - Scope for subscriber activation and final completion.
 * @returns A structural observable with explicit unsubscribe semantics. */
export function toObservable<T>(
  source: ReadonlySignal<T>,
  options: ToObservableOptions,
): Observable<T> {
  let disposed = false;
  const members = new Set<() => void>();
  options.owner.onDispose(() => {
    disposed = true;
    const failures: unknown[] = [];
    for (const finish of [...members]) {
      try {
        finish();
      } catch (error) {
        failures.push(error);
      }
    }
    if (failures.length) throw new AggregateError(failures, 'Observable completion failed');
  });
  const current = computed(() => {
    try {
      return { ok: true as const, value: source() };
    } catch (error) {
      return { ok: false as const, error };
    }
  });
  return {
    subscribe(observer) {
      if (disposed) {
        observer.complete?.();
        return { unsubscribe() {} };
      }
      let open = true;
      let remove: (() => void) | undefined;
      function unsubscribe() {
        if (!open) return;
        open = false;
        members.delete(finish);
        remove?.();
      }
      function finish() {
        if (open) {
          unsubscribe();
          observer.complete?.();
        }
      }
      members.add(finish);
      try {
        remove = options.owner.onActivate(() => {
          const stop = current.subscribe(
            (snapshot) => {
              if (!open) return;
              if (snapshot.ok) observer.next(snapshot.value);
              else {
                unsubscribe();
                observer.error?.(snapshot.error);
              }
            },
            { emitInitial: true },
          );
          if (!open) stop();
          return stop;
        });
        if (!open) remove();
      } catch (cause) {
        unsubscribe();
        throw cause;
      }
      return { unsubscribe };
    },
  };
}
