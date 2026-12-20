import { type Token, token } from '@joinbud/di';

/** One independently constructible development service generation.
 * @typeParam S - Plain facade with primitive properties and methods.
 * @typeParam T - Explicitly allowed transferable state. */
export interface HotGeneration<S extends object, T> {
  /** Application-facing API. Methods are forwarded to the currently active implementation. */
  service: S;
  /** Read only the service's declared transferable state. */
  capture(): T;
  /** Start external work once preparation succeeds. */
  activate(): void;
  /** Release external work while retaining this generation for rollback. */
  deactivate(): void;
  /** Final release after a successful replacement or failed attempt. */
  dispose(): void;
}
/** Contract for one saved native descriptor.
 * @typeParam S - Application-facing method interface.
 * @typeParam T - Compatible transfer snapshot. */
export interface HotDefinition<S extends object, T> {
  /** Canonical module path and top-level identifier emitted by the native compiler. */
  descriptorId: string;
  /** Version for the public interface, dependency set and state migration policy. */
  compatibility: string;
  /** Construct with a validated compatible snapshot, or fresh state on a remount.
   * @param previous - Prior declared state when the contract is compatible. */
  create(previous: T | undefined): HotGeneration<S, T>;
}
/** Stable handle held by compatible consumers.
 * @typeParam S - Service API. */
export interface HotHandle<S extends object> {
  /** DI identity scoped to this registry and compatibility generation. */
  token: Token<S>;
  /** Stable forwarding facade. Previously captured methods resolve on each invocation. */
  service: S;
  /** React boundary key; changes when a remount is required. */
  mountKey: number;
}
/** Redacted status for a module replacement attempt. */
export interface HotReport {
  /** Development application instance. */
  application: string;
  /** Target environment isolated by the registry. */
  environment: string;
  /** Compiler-issued descriptor identity. */
  descriptorId: string;
  /** Monotonic active generation; failure retains the previous value. */
  generation: number;
  /** Whether a compatible swap, remount or failed preparation occurred. */
  status: 'installed' | 'updated' | 'remount' | 'error';
  /** Reason for retention or replacement, without captured application data. */
  reason: string;
}
/** Options for one committed development root. */
export interface HotRegistryOptions {
  /** Identity of this application or request instance. */
  application: string;
  /** Distinct target such as client or SSR. */
  environment: string;
  /** Receives replacement state for a visible overlay or inspector. */
  report?: (event: HotReport) => void;
}
/** Tracks explicit HMR contracts for one development application and environment. */
export interface HotRegistry {
  /** Prepare and atomically activate one replacement, or retain the last good version.
   * @typeParam S - Service facade.
   * @typeParam T - Transferable state.
   * @param definition - New source generation.
   * @param previous - Handle at the accepting boundary, including a renamed descriptor.
   * @returns Stable handle for compatible generations and a fresh handle for remounts. */
  apply<S extends object, T>(
    definition: HotDefinition<S, T>,
    previous?: HotHandle<S>,
  ): HotHandle<S>;
  /** Inspect generation and diagnostic metadata, excluding service values and snapshots. */
  inspect(): readonly HotReport[];
  /** Dispose every active generation and invalidate its facade. */
  dispose(): void;
}
interface Entry {
  id: string;
  current: HotGeneration<object, unknown>;
  handle: HotHandle<object>;
  contract: string;
  shape: string;
  revision: number;
  live: boolean;
}
function surface(service: object) {
  if (
    Object.getPrototypeOf(service) !== Object.prototype &&
    Object.getPrototypeOf(service) !== null
  )
    throw Error('Hot facade requires a plain service object');
  return JSON.stringify(
    Reflect.ownKeys(service)
      .map((key) => {
        const descriptor = Object.getOwnPropertyDescriptor(service, key);
        if (typeof key !== 'string' || !descriptor || !('value' in descriptor))
          throw Error('Hot facade requires named data properties');
        const value = descriptor.value;
        if (value !== null && typeof value === 'object')
          throw Error('Expose owned objects through generation-aware methods');
        if (typeof value === 'function' && Object.keys(value).length)
          throw Error('Expose callable objects through ordinary methods');
        return [key, typeof value];
      })
      .sort(([a], [b]) => a.localeCompare(b)),
  );
}
function facade(get: () => Entry): object {
  const methods = new Map<PropertyKey, (...args: unknown[]) => unknown>();
  function current() {
    const entry = get();
    if (!entry.live) throw Error('Hot service requires a remounted consumer');
    return entry.current.service;
  }
  return new Proxy(Object.create(null) as object, {
    get(_target, key) {
      const obj = current();
      if (!Object.hasOwn(obj, key)) return undefined;
      const v = Reflect.get(obj, key);
      if (typeof v !== 'function') return v;
      if (!methods.has(key))
        methods.set(key, (...args) => {
          const latest = current();
          return Reflect.apply(Reflect.get(latest, key), latest, args);
        });
      return methods.get(key);
    },
    has: (_, key) => Object.hasOwn(current(), key),
    ownKeys: () => Reflect.ownKeys(current()),
    getOwnPropertyDescriptor: (_, key) =>
      Object.hasOwn(current(), key) ? { enumerable: true, configurable: true } : undefined,
    set: () => false,
    deleteProperty: () => false,
    defineProperty: () => false,
    preventExtensions: () => false,
    setPrototypeOf: () => false,
  });
}
function collect(errors: unknown[], fn: () => void) {
  try {
    fn();
  } catch (error) {
    errors.push(error);
  }
}
function fail(errors: unknown[]): never {
  if (errors.length === 1) throw errors[0];
  throw new AggregateError(errors, 'Hot replacement callbacks failed');
}

/** Create an opt-in registry. Construction and state stay local to its caller.
 * @param options - Committed root identity and optional diagnostic observer.
 * @returns A registry private to that development root. */
export function createHotRegistry(options: HotRegistryOptions): HotRegistry {
  const entries = new Map<string, Entry>(),
    reports = new Map<string, HotReport>();
  let sequence = 0,
    closed = false,
    working = false;
  function report(id: string, generation: number, status: HotReport['status'], reason: string) {
    const event = Object.freeze({
      application: options.application,
      environment: options.environment,
      descriptorId: id,
      generation,
      status,
      reason,
    });
    reports.set(id, event);
    try {
      options.report?.(event);
    } catch {
      reports.set(
        id,
        Object.freeze({ ...event, reason: `${event.reason}; diagnostic observer failed` }),
      );
    }
  }
  return {
    apply<S extends object, T>(definition: HotDefinition<S, T>, previous?: HotHandle<S>) {
      if (closed || working) throw Error('Unavailable hot registry');
      const id = definition.descriptorId;
      const same = entries.get(id);
      const old = previous
        ? [...entries.values()].find((entry) => entry.handle === previous)
        : same;
      if (previous && (!old || (same && old !== same)))
        throw Error('Hot handle does not own this replacement');
      if (!id.includes('#') || !definition.compatibility)
        throw Error('Expected canonical descriptor identity and compatibility version');
      working = true;
      let next: HotGeneration<object, unknown> | undefined,
        stopped = false,
        published = false;
      try {
        let compatible = !!old?.live && old.id === id && old.contract === definition.compatibility;
        next = definition.create(compatible ? (old?.current.capture() as T) : undefined);
        const shape = surface(next.service);
        if (compatible && old?.shape !== shape) {
          const first = next;
          next = undefined;
          first.dispose();
          compatible = false;
          next = definition.create(undefined);
          if (surface(next.service) !== shape) throw Error('Inconsistent replacement interface');
        }
        if (old) {
          stopped = true;
          old.current.deactivate();
        }
        next.activate();
        const revision = ++sequence;
        let entry: Entry;
        const prior = old?.current;
        if (compatible && old) {
          entry = old;
          entry.current = next;
          entry.revision = revision;
        } else {
          if (old) {
            old.live = false;
            entries.delete(old.id);
            reports.delete(old.id);
          }
          entry = {
            id,
            current: next,
            contract: definition.compatibility,
            shape,
            revision,
            live: true,
            handle: { token: token(id), service: facade(() => entry), mountKey: revision },
          };
          entries.set(id, entry);
        }
        published = true;
        let cleanupFailed = false;
        try {
          prior?.dispose();
        } catch {
          cleanupFailed = true;
        }
        if (cleanupFailed)
          report(id, revision, 'error', 'Replacement active; retired generation cleanup failed');
        else {
          report(
            id,
            revision,
            !old ? 'installed' : compatible ? 'updated' : 'remount',
            !old
              ? 'First generation'
              : compatible
                ? 'Declared state transferred'
                : 'Contract or interface changed; remount this boundary',
          );
        }
        return entry.handle as HotHandle<S>;
      } catch (error) {
        if (published) throw error;
        const errors = [error];
        if (next) {
          const rejected = next;
          collect(errors, () => rejected.deactivate());
          collect(errors, () => rejected.dispose());
        }
        if (stopped && old?.live) {
          try {
            old.current.activate();
          } catch (rollback) {
            errors.push(rollback);
            old.live = false;
          }
        }
        report(
          old?.id ?? id,
          old?.revision ?? 0,
          'error',
          old?.live
            ? 'Replacement failed; previous generation retained'
            : 'Activation unavailable; remount this boundary',
        );
        fail(errors);
      } finally {
        working = false;
      }
    },
    inspect() {
      return Object.freeze([...reports.values()]);
    },
    dispose() {
      if (closed) return;
      if (working) throw Error('Cannot dispose during hot replacement');
      closed = true;
      const errors: unknown[] = [];
      for (const entry of [...entries.values()].reverse()) {
        entry.live = false;
        collect(errors, () => entry.current.deactivate());
        collect(errors, () => entry.current.dispose());
      }
      entries.clear();
      reports.clear();
      if (errors.length) fail(errors);
    },
  };
}
export {
  type FormInspection,
  type InjectorInspection,
  inspectRuntime,
  type ProviderInspection,
  type ResourceInspection,
  type RuntimeInspection,
  type ScopeInspection,
  type SignalInspection,
} from './inspection.js';
