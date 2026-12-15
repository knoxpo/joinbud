import { expect, test } from 'bun:test';
import { type Observer, toObservable, toSignal } from '@joinbud/interop';
import { toRxObservable } from '@joinbud/interop/rxjs';
import { batch, createReactiveScope, signal } from '@joinbud/signals';
import { map, Subject } from 'rxjs';

test('observable subscriptions activate once per generation, ignore late events and surface terminal state', () => {
  const owner = createReactiveScope();
  let stops = 0;
  const observers: Observer<number>[] = [];
  const value = toSignal(
    {
      subscribe(observer) {
        observers.push(observer);
        return {
          unsubscribe: () => {
            stops++;
          },
        };
      },
    },
    { initialValue: 0, owner },
  );
  expect(observers).toHaveLength(0);
  owner.activate();
  observers[0].next(1);
  owner.deactivate();
  observers[0].next(9);
  expect(value()).toBe(1);
  owner.activate();
  observers[1].error?.('lost');
  expect(value.status()).toBe('error');
  expect(value.error()).toBe('lost');
  observers[1].next(9);
  expect(value()).toBe(1);
  owner.deactivate();
  owner.activate();
  observers[2].complete?.();
  expect(value.status()).toBe('complete');
  owner.dispose();
  expect(stops).toBe(3);
  expect(value.status()).toBe('disposed');
});
test('RxJS Subject input and pipeable output, activation and completion use actual RxJS', () => {
  const owner = createReactiveScope(),
    subject = new Subject<number>(),
    value = toSignal(subject, { owner, initialValue: 1 });
  const output: number[] = [];
  let completed = 0;
  toRxObservable(value, { owner })
    .pipe(map((n) => n * 2))
    .subscribe({ next: (v) => output.push(v), complete: () => completed++ });
  owner.activate();
  subject.next(2);
  batch(() => {
    subject.next(3);
    subject.next(4);
  });
  expect(output).toEqual([2, 4, 8]);
  owner.deactivate();
  subject.next(8);
  owner.activate();
  expect(output).toEqual([2, 4, 8, 8]);
  owner.dispose();
  expect(completed).toBe(1);
});
test('unsubscribing removes ownership; late subscriptions complete after disposal', () => {
  const owner = createReactiveScope(),
    value = signal(2),
    stream = toObservable(value, { owner });
  let complete = 0;
  const sub = stream.subscribe({ next: () => {}, complete: () => complete++ });
  sub.unsubscribe();
  sub.unsubscribe();
  owner.dispose();
  stream.subscribe({ next: () => {}, complete: () => complete++ });
  expect(complete).toBe(1);
});
test('a failed computed terminates its subscriber and reentrant subscriptions see a disposed owner', () => {
  const owner = createReactiveScope(),
    n = signal(1),
    failures: unknown[] = [];
  const read = Object.assign(
    () => {
      const current = n();
      if (current === 2) throw Error('invalid input');
      return current;
    },
    {
      peek: () => n.peek(),
      subscribe: (listener: (value: number) => void) => n.subscribe(listener),
    },
  );
  const stream = toObservable(read, { owner });
  stream.subscribe({ next: () => {}, error: (cause) => failures.push(cause) });
  owner.activate();
  n.set(2);
  n.set(3);
  expect(failures).toHaveLength(1);
  let nested = 0;
  stream.subscribe({
    next: () => {},
    complete: () => {
      stream.subscribe({ next: () => {}, complete: () => nested++ });
    },
  });
  owner.dispose();
  expect(nested).toBe(1);
});
