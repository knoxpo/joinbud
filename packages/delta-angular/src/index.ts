import {
  computed,
  DestroyRef,
  effect,
  Injector,
  inject,
  type Signal,
  signal,
  untracked,
} from '@angular/core';
import { signal as deltaSignal, observe, type ReadonlySignal } from '@joinbud/delta';

/** Where the bridge lives when it is not created in an injection context. */
export interface ToAngularSignalOptions {
  /** Injector whose destruction ends the subscription. Defaults to the current context. */
  injector?: Injector;
}

type State<T> = { readonly value: T } | { readonly error: unknown };

function read<T>(source: ReadonlySignal<T>): State<T> {
  try {
    return { value: source.peek() };
  } catch (error) {
    return { error };
  }
}

/**
 * Expose a Delta signal as a read-only Angular signal, for templates, `computed` and `effect`.
 * One-way: Delta is the owner, Angular follows. Angular's own change detection (zoneless or
 * zone-based) decides when templates update.
 *
 * The subscription ends with the surrounding injection context (a component, directive or
 * service), or with `options.injector`.
 * @typeParam T - Value.
 * @param source - Any Delta signal: a signal, computed, store field or collection aggregate.
 * @param options - Injector to use outside an injection context.
 * @returns An Angular signal. Reading it rethrows the error of a failing Delta computed.
 */
export function toAngularSignal<T>(
  source: ReadonlySignal<T>,
  options?: ToAngularSignalOptions,
): Signal<T> {
  const destroyRef = options?.injector ? options.injector.get(DestroyRef) : inject(DestroyRef);
  const state = signal(read(source));
  destroyRef.onDestroy(observe(source, () => state.set(read(source))));
  return computed(() => {
    const current = state();
    if ('error' in current) throw current.error;
    return current.value;
  });
}

/**
 * Expose an Angular signal as a read-only Delta signal, for Delta computeds, effects and
 * collections. One-way: Angular owns the value.
 *
 * Updates arrive when Angular runs its effects (during change detection, or a microtask
 * later), not synchronously with the Angular write: Angular offers no public synchronous
 * subscription. Read the Delta signal after Angular has settled, as a template does.
 * The bridge ends with the surrounding injection context, or with `options.injector`.
 * @typeParam T - Value.
 * @param source - Any Angular signal.
 * @param options - Injector to use outside an injection context.
 * @returns A Delta signal holding the latest value Angular delivered.
 */
export function fromAngularSignal<T>(
  source: Signal<T>,
  options?: ToAngularSignalOptions,
): ReadonlySignal<T> {
  const injector = options?.injector ?? inject(Injector);
  const target = deltaSignal(untracked(source));
  effect(() => target.set(source()), { injector });
  return target.asReadonly();
}
