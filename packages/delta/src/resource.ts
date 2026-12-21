import { computed, type ReadonlySignal, signal } from './graph.js';
import { watch } from './scope.js';

/** The host's `AbortSignal` where one exists, otherwise its readable part. */
export type HostAbortSignal = typeof globalThis extends { AbortSignal: { prototype: infer S } }
  ? S
  : { readonly aborted: boolean };

/**
 * What a resource currently holds. `value` is the last loaded value, kept while reloading.
 * @typeParam V - Loaded value.
 */
export type ResourceState<V> =
  | { readonly status: 'loading'; readonly value: V | undefined; readonly error: undefined }
  | { readonly status: 'ready'; readonly value: V; readonly error: undefined }
  | { readonly status: 'error'; readonly value: V | undefined; readonly error: unknown };

/**
 * Source and loader of a resource.
 * @typeParam S - Source value.
 * @typeParam V - Loaded value.
 */
export interface ResourceOptions<S, V> {
  /** Tracked read; a changed result starts a new load and cancels the one in flight. */
  source: () => S;
  /** Runs outside dependency tracking. `abortSignal` is undefined on a host without one. */
  load: (source: S, context: { abortSignal: HostAbortSignal | undefined }) => V | PromiseLike<V>;
}

/**
 * Asynchronous value on the reactive graph.
 * @typeParam V - Loaded value.
 */
export interface Resource<V> {
  /** Status, last value and error as one snapshot. */
  readonly state: ReadonlySignal<ResourceState<V>>;
  /** The last loaded value. */
  readonly value: ReadonlySignal<V | undefined>;
  /** Load again for the current source, cancelling a load in flight. */
  reload(): void;
}

interface Abort {
  readonly signal: HostAbortSignal;
  abort(): void;
}

/**
 * Create a resource owned by the running scope: it loads once the scope is active and is
 * cancelled when the scope stops. No cache, retry or persistence.
 * @typeParam S - Source value.
 * @typeParam V - Loaded value.
 * @param options - Source and loader.
 * @returns The resource. Must be created inside `scope.run()`.
 */
export function resource<S, V>(options: ResourceOptions<S, V>): Resource<V> {
  const state = signal<ResourceState<V>>({ status: 'loading', value: undefined, error: undefined });
  const source = computed(options.source);
  const reloads = signal(0);
  let generation = 0;
  watch(
    () => {
      reloads();
      source();
      // A new object per change, so the watch always delivers.
      return {};
    },
    () => {
      const current = ++generation;
      const Controller = (globalThis as { AbortController?: new () => Abort }).AbortController;
      const controller = Controller && new Controller();
      const settle = (next: ResourceState<V>) => {
        // A load that was superseded or whose owner stopped never writes.
        if (current === generation) state.set(next);
      };
      const previous = state.peek().value;
      state.set({ status: 'loading', value: previous, error: undefined });
      const fail = (error: unknown) => settle({ status: 'error', value: previous, error });
      try {
        const result = options.load(source.peek(), { abortSignal: controller?.signal });
        if (typeof (result as PromiseLike<V> | undefined)?.then === 'function')
          (result as PromiseLike<V>).then(
            (value) => settle({ status: 'ready', value, error: undefined }),
            fail,
          );
        else settle({ status: 'ready', value: result as V, error: undefined });
      } catch (error) {
        fail(error);
      }
      return () => {
        generation++;
        controller?.abort();
      };
    },
    { emitInitial: true },
  );
  return {
    state: state.asReadonly(),
    value: computed(() => state().value),
    reload: () => reloads.update((count) => count + 1),
  };
}
