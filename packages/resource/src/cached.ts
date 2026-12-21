import { decoratorsOf, defineDecorator } from '@joinbud/decorators';
import { acquire, createResourceCache, type ResourceCache } from './cache.js';

/**
 * How `@cache` keys and keeps results.
 * @typeParam A - The cached function's parameters.
 */
export interface CacheOptions<A extends unknown[]> {
  /** Milliseconds a completed result stays fresh. Defaults to forever. */
  ttl?: number;
  /** Cache key for one call. Defaults to `JSON.stringify(args)`. */
  key?: (...args: A) => string;
  /** Results kept at once; the oldest completed one is evicted first. Defaults to 128. */
  maxEntries?: number;
}

const stores = Symbol('cache');

/**
 * Caches an async function's results by argument and shares calls already in flight.
 *
 * The cache belongs to the function, so it is shared by every caller in the process. On a
 * server that includes every request: include the user in `key`, or do not cache per-user data.
 * @typeParam A - The function's parameters, inferred from the decorated function.
 * @typeParam R - What its promise resolves to, inferred the same way.
 * @param options - Freshness, key and capacity.
 * @returns The decorator.
 */
export function cache<A extends unknown[], R>(options: CacheOptions<A> = {}) {
  const ttl = options.ttl ?? Number.POSITIVE_INFINITY;
  const key = options.key ?? ((...args: A) => JSON.stringify(args));
  return defineDecorator<(...args: A) => Promise<R>>('cache', (fn, context) => {
    const store = createResourceCache<R>(options.maxEntries);
    context.metadata[stores] = store;
    return async function cached(this: unknown, ...args: A) {
      const lease = acquire(store, key(...args), ttl, false, () => fn.apply(this, args));
      try {
        return await lease.promise;
      } finally {
        lease.release();
      }
    };
  });
}

/**
 * Drops every cached result of a `@cache` function.
 * @param fn - A function decorated with {@link cache}.
 */
export function clearCache(fn: (...args: never[]) => unknown): void {
  const store = decoratorsOf(fn)?.metadata[stores] as ResourceCache<unknown> | undefined;
  if (!store) throw new TypeError(`${fn.name || 'This function'} is not @cache`);
  store.clear();
}
