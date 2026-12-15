import { expect, test } from 'bun:test';
import { batch, computed, createReactiveScope, effect, flushEffects, signal, watch } from './index';

test('effects activate after registration, settle a batch, and release on deactivate and dispose', () => {
  const scope = createReactiveScope();
  const n = signal(1);
  const events: string[] = [];
  scope.run(() =>
    effect(() => {
      const value = n();
      events.push(`run ${value}`);
      return () => events.push(`stop ${value}`);
    }),
  );
  flushEffects(scope);
  expect(events).toEqual([]);
  scope.activate();
  flushEffects(scope);
  batch(() => {
    n.set(2);
    n.set(3);
  });
  flushEffects(scope);
  n.set(4);
  scope.deactivate();
  flushEffects(scope);
  scope.activate();
  flushEffects(scope);
  scope.dispose();
  scope.dispose();
  n.set(5);
  flushEffects(scope);
  expect(events).toEqual(['run 1', 'stop 1', 'run 3', 'stop 3', 'run 4', 'stop 4']);
  expect(() => scope.activate()).toThrow('disposed');
});

test('watches isolate callback reads and keep cleanup while projected value is equal', () => {
  const scope = createReactiveScope();
  const input = signal(0);
  const unrelated = signal(0);
  const seen: number[] = [];
  const cleanup: number[] = [];
  scope.run(() =>
    watch(
      () => input() % 2,
      (value) => {
        unrelated();
        seen.push(value);
        return () => {
          cleanup.push(value);
        };
      },
      { emitInitial: true },
    ),
  );
  scope.activate();
  flushEffects(scope);
  unrelated.set(4);
  input.set(2);
  flushEffects(scope);
  expect(seen).toEqual([0]);
  expect(cleanup).toEqual([]);
  input.set(3);
  flushEffects(scope);
  scope.dispose();
  expect(seen).toEqual([0, 1]);
  expect(cleanup).toEqual([0, 1]);
});

test('equal computed values suppress effects and unrelated jobs settle after failure', async () => {
  const errors: unknown[] = [];
  const scope = createReactiveScope({ onError: (error) => errors.push(error) });
  const x = signal(0);
  const parity = computed(() => x() % 2);
  let runs = 0;
  scope.run(() => {
    effect(() => {
      parity();
      runs++;
    });
    effect(() => {
      if (x() > 0) throw new Error('effect failed');
    });
  });
  scope.activate();
  await Promise.resolve();
  x.set(2);
  await Promise.resolve();
  expect(runs).toBe(1);
  expect(errors).toHaveLength(1);
  x.set(3);
  expect(() => flushEffects(scope)).toThrow('effect failed');
  expect(runs).toBe(2);
  scope.dispose();
});

test('activation rolls back and final cleanup survives errors in reverse order', () => {
  const scope = createReactiveScope();
  const events: string[] = [];
  scope.onActivate(() => {
    events.push('start');
    return () => {
      events.push('stop');
    };
  });
  const unregister = scope.onActivate(() => {
    throw Error('open failed');
  });
  expect(() => scope.activate()).toThrow('open failed');
  unregister();
  scope.onDispose(() => {
    events.push('first');
  });
  scope.onDispose(() => {
    events.push('second');
    throw Error('close failed');
  });
  scope.activate();
  expect(() => scope.dispose()).toThrow('close failed');
  scope.dispose();
  expect(events).toEqual(['start', 'stop', 'start', 'stop', 'second', 'first']);
});

test('a queued watch can be stopped and scope entry ends at the async boundary', async () => {
  const scope = createReactiveScope();
  const n = signal(1);
  const seen: number[] = [];
  const stop = scope.run(() =>
    watch(n, (value) => {
      seen.push(value);
    }),
  );
  scope.activate();
  flushEffects(scope);
  n.set(2);
  stop();
  flushEffects(scope);
  expect(seen).toEqual([]);
  await scope.run(async () => {
    await Promise.resolve();
    expect(() => effect(() => {})).toThrow('scope.run');
  });
  scope.dispose();
});

test('an effect failure without a handler is logged and never rejects', async () => {
  const logged: unknown[] = [];
  const original = console.error;
  const rejections: unknown[] = [];
  const onRejection = (reason: unknown) => rejections.push(reason);
  process.on('unhandledRejection', onRejection);
  console.error = (error: unknown) => logged.push(error);
  try {
    const scope = createReactiveScope();
    scope.run(() =>
      effect(() => {
        throw new Error('boom');
      }),
    );
    scope.activate();
    await new Promise((resolve) => setTimeout(resolve, 5));
    scope.dispose();
  } finally {
    console.error = original;
    process.off('unhandledRejection', onRejection);
  }
  expect(logged.map(String)).toEqual(['Error: boom']);
  expect(rejections).toEqual([]);
});
