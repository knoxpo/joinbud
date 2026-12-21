import { batch, computed, type ReactiveScope, type ReadonlySignal, signal } from '@joinbud/signals';
import { abortable, acquire, type ResourceCache } from './cache.js';

export { createResourceCache, type ResourceCache } from './cache.js';
export { type CacheOptions, cache, clearCache } from './cached.js';

/** Distinguishes initial loading, retained prior data and terminal outcomes. */
export type ResourceStatus = 'idle' | 'loading' | 'refreshing' | 'success' | 'error' | 'cancelled';
/** Outcome of one explicit reload or preload.
 * @typeParam V - Successfully loaded value. */
export type ResourceResult<V> =
  | { status: 'success'; value: V }
  | { status: 'error'; error: unknown }
  | { status: 'cancelled' };
/** Input and cancellation boundary for one idempotent read.
 * @typeParam P - Synchronously tracked parameter snapshot. */
export interface LoaderContext<P> {
  /** Parameter snapshot captured for this run. */
  params: P;
  /** Aborts when this load has no interested owner or the operation is cancelled. */
  abortSignal: AbortSignal;
  /** One-based attempt within the run. */
  attempt: number;
}
/** Scheduling, retry and explicit caching policy.
 * @typeParam P - Parameter snapshot.
 * @typeParam V - Loaded value. */
export interface ResourcePolicy<P, V> {
  /** Delay eligible parameter-driven starts after the last edit. */
  debounceMs?: number;
  /** Minimum interval between parameter-driven loader starts. */
  throttleMs?: number;
  /** Maximum total attempts, including the initial read. Defaults to one. */
  maxAttempts?: number;
  /** Backoff in milliseconds after each failed attempt. */
  retryDelayMs?: (failedAttempt: number) => number;
  /** Opt-in cache owned and keyed by the caller. */
  cache?: CachePolicy<P, V>;
}
/** Shared only among consumers explicitly given the same cache instance.
 * @typeParam P - Parameter type used to compute a stable key.
 * @typeParam V - Result type held in the cache. */
export interface CachePolicy<P, V> {
  /** Explicit cache scope for this request, tenant or feature. */
  scope: ResourceCache<V>;
  /** Stable namespaced key for equivalent reads. */
  key: (params: P) => string;
  /** Maximum age in milliseconds for a completed result. Zero deduplicates only overlapping loads. */
  maxAgeMs: number;
}
/** Compatibility and redaction boundary for optional transfer data.
 * @typeParam P - Parameter snapshot used to identify the transferred resource.
 * @typeParam V - Resource value. */
export interface ResourceTransferPolicy<P, V> {
  /** Stable application/root and owner scope identity. */
  scope: string;
  /** Domain schema version used to reject incompatible payloads. */
  version: string;
  /** Resource key within this owner's namespace. */
  key: (params: P) => string;
  /** Freshness window measured from successful load time. */
  maxAgeMs: number;
  /** Encode only explicitly transferable values. */
  encode: (value: V) => unknown;
  /** Validate and decode untrusted transferred data. */
  decode: (payload: unknown) => V;
}
/** Versioned allowlisted transfer record for compatible first hydration. */
export interface ResourceTransfer {
  /** Domain schema version. */
  version: string;
  /** Application/root and instance namespace. */
  scope: string;
  /** Parameter-specific resource key. */
  key: string;
  /** Time of the original successful load in epoch milliseconds. */
  loadedAt: number;
  /** Data produced by the explicit encoder. */
  payload: unknown;
}
/** Defines a pure resource description and its optional committed owner.
 * @typeParam P - Type of the tracked parameter snapshot.
 * @typeParam V - Successful resource value. */
export interface ResourceOptions<P, V> {
  /** Synchronous read whose dependencies determine when a new run is required. */
  params: () => P;
  /** Idempotent read, invoked outside render and given a cancellable request context. */
  loader: (context: LoaderContext<P>) => V | Promise<V>;
  /** Optional explicit owner authorized to activate, deactivate and release the resource. */
  owner?: ReactiveScope;
  /** Optional timing, retry and cache settings. */
  policy?: ResourcePolicy<P, V>;
  /** Optional serialization policy; omitted resources do not produce transfer payloads. */
  transfer?: ResourceTransferPolicy<P, V>;
}
/** Active-owner read with explicit preloading and cancellation.
 * @typeParam V - Successful result type. */
export interface Resource<V> {
  /** Latest operation state, distinguishing retained values during refresh. */
  status: ReadonlySignal<ResourceStatus>;
  /** Last successful value, retained during refresh, error or cancellation. */
  value: ReadonlySignal<V | undefined>;
  /** Failure from the most recent current run. */
  error: ReadonlySignal<unknown>;
  /** Observe parameters and start work under a committed owner. */
  activate(): void;
  /** Stop observation and cancel this owner's pending operation. */
  deactivate(): void;
  /** Cancel the current run while keeping parameter observation active. */
  cancel(): void;
  /** Run a fresh read for the active owner, bypassing completed cache values. */
  refresh(): Promise<ResourceResult<V>>;
  /** Perform one explicitly authorized read without activating ongoing observation. */
  preload(): Promise<ResourceResult<V>>;
  /** Export a compatible current success using the caller-supplied codec. */
  transfer(): ResourceTransfer | undefined;
  /** Apply a compatible fresh transfer prior to activation.
   * @param record - Transfer record for this exact resource and scope.
   * @returns Whether the payload was accepted. */
  seed(record: ResourceTransfer): boolean;
  /** Permanently release observation, pending work and owner registrations. */
  dispose(): void;
}
function duration(ms: number) {
  if (!Number.isSafeInteger(ms) || ms < 0 || ms > 2_147_483_647)
    throw Error('Invalid resource duration');
  return ms;
}
function wait(ms: number, signal: AbortSignal) {
  signal.throwIfAborted();
  if (!ms) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      reject(new DOMException('Resource wait cancelled', 'AbortError'));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', stop);
      resolve();
    }, ms);
    signal.addEventListener('abort', stop, { once: true });
  });
}
function keyOf(key: string) {
  if (typeof key !== 'string' || !key.trim()) throw Error('Expected a non-empty resource key');
  return key;
}

/** Construct a resource. Unowned resources wait for activation or explicit preload.
 * @typeParam P - Tracked parameter snapshot type.
 * @typeParam V - Successful read type.
 * @param options - Parameter reader, loader, scheduling and ownership policy.
 * @returns A readable resource with restartable ownership. */
export function resource<P, V>(options: ResourceOptions<P, V>): Resource<V> {
  const params = computed(options.params),
    policy = options.policy ?? {};
  const attempts = policy.maxAttempts ?? 1;
  if (!Number.isSafeInteger(attempts) || attempts < 1 || attempts > 16)
    throw Error('Resource maxAttempts must be 1 through 16');
  const debounce = duration(policy.debounceMs ?? 0),
    throttle = duration(policy.throttleMs ?? 0);
  if (policy.cache) duration(policy.cache.maxAgeMs);
  if (options.transfer) {
    keyOf(options.transfer.scope);
    keyOf(options.transfer.version);
    duration(options.transfer.maxAgeMs);
  }
  const status = signal<ResourceStatus>('idle'),
    value = signal<V | undefined>(undefined),
    error = signal<unknown>(undefined);
  let active = false,
    disposed = false,
    hasValue = false,
    lastStart = 0,
    loadedAt = 0,
    loadedKey: string | undefined;
  let revision = 0;
  let stopParams: (() => void) | undefined, current: AbortController | undefined;
  const releases: (() => void)[] = [];
  function assertOpen() {
    if (disposed) throw Error('Resource has been disposed');
  }
  function cancel() {
    if (current) {
      const prior = current;
      current = undefined;
      prior.abort();
      status.set('cancelled');
    }
  }
  function compatible(at: number) {
    // The timestamp comes from the server's clock. One that is ahead of this client's
    // gives a negative age, which still means fresh.
    return Number.isFinite(at) && Date.now() - at < (options.transfer?.maxAgeMs ?? 0);
  }
  async function run(p: P, kind: 'auto' | 'refresh' | 'preload'): Promise<ResourceResult<V>> {
    const prior = current;
    if ((import.meta as { env?: { JOINBUD_INSPECT?: boolean } }).env?.JOINBUD_INSPECT === true)
      revision++;
    const op = new AbortController();
    current = op;
    prior?.abort();
    let release: (() => void) | undefined,
      stopOnce: (() => void) | undefined,
      cacheTime: (() => number | undefined) | undefined;
    const owns = () => current === op && !disposed && !op.signal.aborted;
    const releaseLease = () => release?.();
    op.signal.addEventListener('abort', releaseLease, { once: true });
    try {
      batch(() => {
        status.set(hasValue ? 'refreshing' : 'loading');
        error.set(undefined);
      });
      if (!active)
        stopOnce = params.subscribe(() => {
          if (owns()) cancel();
        });
      await wait(
        kind === 'auto' ? Math.max(debounce, lastStart + throttle - Date.now()) : 0,
        op.signal,
      );
      op.signal.throwIfAborted();
      lastStart = Date.now();
      async function load(abortSignal: AbortSignal): Promise<V> {
        for (let attempt = 1; ; attempt++) {
          abortSignal.throwIfAborted();
          try {
            return await options.loader({ params: p, abortSignal, attempt });
          } catch (cause) {
            if (attempt >= attempts || abortSignal.aborted) throw cause;
            await wait(duration(policy.retryDelayMs?.(attempt) ?? 0), abortSignal);
          }
        }
      }
      let work: Promise<V>;
      if (policy.cache) {
        const leased = acquire(
          policy.cache.scope,
          keyOf(policy.cache.key(p)),
          policy.cache.maxAgeMs,
          kind === 'refresh',
          load,
        );
        release = leased.release;
        work = leased.promise;
        cacheTime = leased.loadedAt;
      } else work = load(op.signal);
      const result = await abortable(work, op.signal);
      if (!owns()) return { status: 'cancelled' };
      const key = options.transfer ? keyOf(options.transfer.key(p)) : undefined;
      hasValue = true;
      loadedAt = cacheTime?.() ?? Date.now();
      loadedKey = key;
      batch(() => {
        value.set(result);
        status.set('success');
      });
      return { status: 'success', value: result };
    } catch (cause) {
      if (!owns()) return { status: 'cancelled' };
      // This operation's own abort returned above. What remains is a shared cached load
      // being aborted, or a loader throwing its own AbortError: that one failed and must
      // show its error.
      if (cause instanceof DOMException && cause.name === 'AbortError' && policy.cache) {
        status.set('cancelled');
        return { status: 'cancelled' };
      }
      batch(() => {
        error.set(cause);
        status.set('error');
      });
      return { status: 'error', error: cause };
    } finally {
      op.signal.removeEventListener('abort', releaseLease);
      release?.();
      stopOnce?.();
      if (current === op) current = undefined;
    }
  }
  const api: Resource<V> = {
    status: status.asReadonly(),
    value: value.asReadonly(),
    error: error.asReadonly(),
    cancel,
    activate() {
      assertOpen();
      if (active) return;
      active = true;
      try {
        stopParams = params.subscribe((p) => {
          void run(p, 'auto');
        });
        const p = params.peek();
        if (!(options.transfer && loadedKey === options.transfer.key(p) && compatible(loadedAt)))
          void run(p, 'auto');
      } catch (cause) {
        active = false;
        stopParams?.();
        stopParams = undefined;
        throw cause;
      }
    },
    deactivate() {
      active = false;
      stopParams?.();
      stopParams = undefined;
      cancel();
    },
    refresh() {
      assertOpen();
      if (!active) throw Error('Refresh requires an active owner');
      return run(params.peek(), 'refresh');
    },
    preload() {
      assertOpen();
      return run(params.peek(), 'preload');
    },
    transfer() {
      assertOpen();
      const transfer = options.transfer;
      if (
        !transfer ||
        status.peek() !== 'success' ||
        !loadedKey ||
        loadedKey !== transfer.key(params.peek()) ||
        !compatible(loadedAt)
      )
        return undefined;
      return {
        scope: transfer.scope,
        key: loadedKey,
        version: transfer.version,
        loadedAt,
        payload: transfer.encode(value.peek() as V),
      };
    },
    seed(record) {
      assertOpen();
      const transfer = options.transfer;
      if (
        active ||
        current ||
        !transfer ||
        record.scope !== transfer.scope ||
        record.version !== transfer.version ||
        record.key !== keyOf(transfer.key(params.peek())) ||
        !compatible(record.loadedAt)
      )
        return false;
      const decoded = transfer.decode(record.payload);
      loadedAt = record.loadedAt;
      loadedKey = record.key;
      hasValue = true;
      batch(() => {
        value.set(decoded);
        error.set(undefined);
        status.set('success');
      });
      return true;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      api.deactivate();
      for (const release of releases.splice(0)) release();
    },
  };
  if ((import.meta as { env?: { JOINBUD_INSPECT?: boolean } }).env?.JOINBUD_INSPECT === true) {
    Object.defineProperty(api, Symbol.for('joinbud.inspect.v1'), {
      value: () => ({ kind: 'resource', revision, status: status.peek(), active, disposed }),
    });
  }
  if (options.owner) {
    releases.push(
      options.owner.onActivate(() => {
        api.activate();
        return api.deactivate;
      }),
    );
    releases.push(options.owner.onDispose(api.dispose));
  }
  return api;
}

/** Metadata for one explicit mutation invocation. */
export interface ActionOptions {
  /** Caller-assigned key passed to a server that implements idempotent mutation handling. */
  idempotencyKey?: string;
  /** Optional cancellation of the caller's command. */
  abortSignal?: AbortSignal;
}
/** Define an explicit mutation with one execution per invocation and no automatic replay.
 * @typeParam I - Mutation input.
 * @typeParam O - Operation result.
 * @param execute - Caller-controlled mutation, including how to forward an idempotency key.
 * @returns A function that performs a single explicit operation. */
export function action<I, O>(execute: (input: I, options: ActionOptions) => O | Promise<O>) {
  return async (input: I, options: ActionOptions = {}): Promise<O> => {
    options.abortSignal?.throwIfAborted();
    return execute(input, options);
  };
}
