import type { ReadonlySignal } from '@joinbud/signals';
import { Observable as RxObservable } from 'rxjs';
import { type ToObservableOptions, toObservable } from './index.js';

/** Expose a real RxJS Observable, including its pipeable operator API.
 * @typeParam T - Signal value type.
 * @param source - Signal supplying settled snapshots.
 * @param options - Scope controlling activation and completion.
 * @returns A native RxJS Observable sharing the structural adapter's semantics. */
export function toRxObservable<T>(
  source: ReadonlySignal<T>,
  options: ToObservableOptions,
): RxObservable<T> {
  const events = toObservable(source, options);
  return new RxObservable((subscriber) => events.subscribe(subscriber));
}
