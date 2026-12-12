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

/**
 * Creates an independently owned synchronous value and its observation API.
 * @typeParam T - Type of the initial and subsequent values.
 * @param initial - Starting value, retained by reference.
 * @param options - Optional value equality policy.
 * @returns A callable writable signal.
 */
export function signal<T>(initial: T, options: SignalOptions<T> = {}): WritableSignal<T> {
  let current = initial;
  const listeners = new Set<(value: T) => void>();
  const equal = options.equal ?? Object.is;
  const read = () => current;
  function subscribe(listener: (value: T) => void, options: SubscribeOptions = {}) {
    const subscription = (value: T) => listener(value);
    listeners.add(subscription);
    try {
      if (options.emitInitial) listener(current);
    } catch (error) {
      listeners.delete(subscription);
      throw error;
    }
    return () => {
      listeners.delete(subscription);
    };
  }
  function set(next: T) {
    if (equal(current, next)) return;
    current = next;
    for (const listener of [...listeners]) {
      if (listeners.has(listener)) listener(next);
    }
  }
  const readonly = Object.assign(() => read(), { peek: read, subscribe });
  return Object.assign(() => read(), {
    peek: read,
    subscribe,
    set,
    update: (updater: (value: T) => T) => set(updater(current)),
    asReadonly: () => readonly,
  });
}
