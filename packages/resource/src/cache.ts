declare const resultType: unique symbol;
/** Owner-local cache of completed and in-flight loads.
 * @typeParam V - Values belonging to this cache. */
export interface ResourceCache<V> {
  /** Resolved type witness, absent at runtime. */
  readonly [resultType]?: V;
  /** Evict completed values and abort outstanding shared loads. */
  clear(): void;
}
interface Slot<V> {
  promise: Promise<V>;
  completeAt?: number;
  controller: AbortController;
  users: number;
}
interface Storage<V> {
  slots: Map<string, Slot<V>>;
  limit: number;
}
const stores = new WeakMap<object, Storage<unknown>>();

export function abortable<V>(work: Promise<V>, signal: AbortSignal): Promise<V> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(new DOMException('Resource operation cancelled', 'AbortError'));
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

/** Create an isolated cache for one explicit application, request or feature owner.
 * @typeParam V - Type shared by entries under the caller's key space.
 * @param maxEntries - Maximum concurrent or retained entries; defaults to 128.
 * @returns An empty cache with no global sharing. */
export function createResourceCache<V>(maxEntries = 128): ResourceCache<V> {
  if (!Number.isSafeInteger(maxEntries) || maxEntries < 1)
    throw Error('Invalid resource cache capacity');
  const slots = new Map<string, Slot<V>>();
  const cache = {
    clear() {
      const previous = [...slots.values()];
      slots.clear();
      for (const slot of previous) slot.controller.abort();
    },
  };
  stores.set(cache, { slots, limit: maxEntries });
  return cache;
}
export function acquire<V>(
  cache: ResourceCache<V>,
  key: string,
  age: number,
  force: boolean,
  load: (signal: AbortSignal) => Promise<V>,
) {
  const storage = stores.get(cache) as Storage<V> | undefined;
  if (!storage) throw Error('Unknown resource cache scope');
  const { slots, limit } = storage;
  let slot = slots.get(key);
  // A forced refresh must not join a load that started before the refresh was asked for.
  // The evicted load keeps serving its existing users; every removal checks slot identity.
  if (slot && (force || (slot.completeAt !== undefined && Date.now() - slot.completeAt >= age))) {
    slots.delete(key);
    slot = undefined;
  }
  if (!slot) {
    if (slots.size >= limit) {
      const oldest = [...slots].find(([, s]) => s.completeAt !== undefined);
      if (!oldest) throw Error('Resource cache capacity reached');
      slots.delete(oldest[0]);
    }
    const controller = new AbortController();
    const promise = abortable(
      Promise.resolve().then(() => {
        controller.signal.throwIfAborted();
        return load(controller.signal);
      }),
      controller.signal,
    );
    const entry: Slot<V> = { controller, promise, users: 0 };
    slot = entry;
    slots.set(key, entry);
    promise.then(
      () => {
        entry.completeAt = Date.now();
      },
      () => {
        if (slots.get(key) === entry) slots.delete(key);
      },
    );
  } else {
    slots.delete(key);
    slots.set(key, slot);
  }
  const leased = slot;
  leased.users++;
  let released = false;
  return {
    promise: leased.promise,
    loadedAt: () => leased.completeAt,
    release() {
      if (released) return;
      released = true;
      if (--leased.users === 0 && leased.completeAt === undefined) {
        if (slots.get(key) === leased) slots.delete(key);
        leased.controller.abort();
      }
    },
  };
}
