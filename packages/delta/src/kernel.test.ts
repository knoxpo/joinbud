import { expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import {
  batch,
  combine,
  computed,
  createReactiveScope,
  effect,
  flushEffects,
  hostListener,
  linkedSignal,
  mergeSignals,
  observe,
  type ReadonlySignal,
  select,
  signal,
  untracked,
  type WritableSignal,
  watch,
} from './index';
import { derive, graphSpec, random, reference } from './testing';

function scoped() {
  const errors: unknown[] = [];
  const scope = createReactiveScope({ onError: (error) => errors.push(error) });
  scope.activate();
  return { scope, errors };
}

test('A-01 CORE-01/04: writes are synchronous and an equal write publishes nothing', () => {
  const count = signal(1);
  const seen: number[] = [];
  const stop = count.subscribe((value) => seen.push(value));
  count.set(1);
  expect(seen).toEqual([]);
  count.set(2);
  expect(count()).toBe(2);
  expect(seen).toEqual([2]);
  count.update((value) => value + 1);
  expect(seen).toEqual([2, 3]);
  stop();
  stop();
  count.set(9);
  expect(seen).toEqual([2, 3]);

  const point = signal({ x: 1 }, { equal: (a, b) => a.x === b.x });
  const first = point();
  point.set({ x: 1 });
  expect(point()).toBe(first);

  const initial: number[] = [];
  count.subscribe((value) => initial.push(value), { emitInitial: true })();
  expect(initial).toEqual([9]);
});

test('A-02 CORE-02/04: computed is lazy, cached and skips work when inputs are unchanged', () => {
  const a = signal(1);
  let runs = 0;
  const double = computed(() => {
    runs++;
    return a() * 2;
  });
  expect(runs).toBe(0);
  expect(double()).toBe(2);
  expect(double()).toBe(2);
  expect(runs).toBe(1);
  a.set(2);
  expect(runs).toBe(1);
  expect(double.peek()).toBe(4);
  expect(runs).toBe(2);
  // An unrelated write does not recompute an unobserved node.
  signal(0).set(1);
  expect(double()).toBe(4);
  expect(runs).toBe(2);
});

test('A-03 CORE-02: a branch switch drops the dependency it stopped reading', () => {
  const useA = signal(true);
  const a = signal(1);
  const b = signal(10);
  let runs = 0;
  const picked = computed(() => {
    runs++;
    return useA() ? a() : b();
  });
  const seen: number[] = [];
  picked.subscribe((value) => seen.push(value));
  useA.set(false);
  expect(seen).toEqual([10]);
  const before = runs;
  a.set(2);
  expect(runs).toBe(before);
  b.set(11);
  expect(seen).toEqual([10, 11]);
});

test('A-04 CORE-03 TX-07: a diamond runs each node once and never shows a mixed state', () => {
  const source = signal(1);
  const left = computed(() => source() + 1);
  const right = computed(() => source() * 10);
  let runs = 0;
  const joined = computed(() => {
    runs++;
    return `${left()}:${right()}`;
  });
  const seen: string[] = [];
  joined.subscribe((value) => seen.push(value));
  runs = 0;
  source.set(2);
  expect(seen).toEqual(['3:20']);
  expect(runs).toBe(1);
  // An unchanged intermediate stops propagation.
  const parity = computed(() => source() % 2);
  let downstream = 0;
  const label = computed(() => {
    downstream++;
    return parity() ? 'odd' : 'even';
  });
  label.subscribe(() => {});
  downstream = 0;
  source.set(4);
  expect(downstream).toBe(0);
});

test('A-05: a 10,000-deep chain updates and tears down without recursion', () => {
  const source = signal(0);
  let node: ReadonlySignal<number> = source;
  for (let i = 0; i < 10_000; i++) {
    const previous = node;
    node = computed(() => previous() + 1);
    // Evaluate bottom-up: a first read of a cold chain nests one derive call per level.
    node();
  }
  source.set(1);
  expect(node()).toBe(10_001);
  const seen: number[] = [];
  const stop = node.subscribe((value) => seen.push(value));
  source.set(2);
  expect(seen).toEqual([10_002]);
  stop();
  source.set(3);
  expect(node()).toBe(10_003);
});

test('A-06 CORE-05: untracked and peek read without subscribing and restore after a throw', () => {
  const a = signal(1);
  const b = signal(1);
  let runs = 0;
  const sum = computed(() => {
    runs++;
    return a() + untracked(b) + b.peek();
  });
  sum.subscribe(() => {});
  runs = 0;
  b.set(2);
  expect(runs).toBe(0);
  expect(() =>
    untracked(() => {
      throw new Error('boom');
    }),
  ).toThrow('boom');
  const tracked = computed(() => {
    try {
      untracked(() => {
        throw new Error('inner');
      });
    } catch {}
    return a();
  });
  const seen: number[] = [];
  tracked.subscribe((value) => seen.push(value));
  a.set(5);
  expect(seen).toEqual([5]);
});

test('A-07 CORE-06/07/09: errors are cached and retried; cycles, writes and thenables are rejected', () => {
  const a = signal(0);
  let runs = 0;
  const risky = computed(() => {
    runs++;
    if (a() === 0) throw new Error('zero');
    return 10 / a();
  });
  expect(() => risky()).toThrow('zero');
  expect(() => risky()).toThrow('zero');
  expect(runs).toBe(1);
  a.set(2);
  expect(risky()).toBe(5);

  const self: ReadonlySignal<number> = computed(function total() {
    return other() + 1;
  });
  const other: ReadonlySignal<number> = computed(function tax() {
    return self() + 1;
  });
  expect(() => self()).toThrow('Reactive cycle: total -> tax -> total');

  const target = signal(0);
  expect(() => computed(() => target.set(1))()).toThrow('cannot write a signal');
  expect(target()).toBe(0);
  expect(() => computed(async () => 1)()).toThrow('must be synchronous');
  expect(() => batch(async () => {})).toThrow('must be synchronous');
  // The collector survives each failure.
  const after = computed(() => a() + 1);
  expect(after()).toBe(3);
  a.set(3);
  expect(after()).toBe(4);
  const { set } = target;
  expect(() => set(1)).toThrow('must be called on their signal');
});

test('A-08 CORE-08: effects dedupe, clean up before rerun and survive a failing neighbour', () => {
  const { scope, errors } = scoped();
  const a = signal(1);
  const log: string[] = [];
  scope.run(() => {
    effect(() => {
      const value = a();
      log.push(`run ${value}`);
      return () => log.push(`clean ${value}`);
    });
    effect(() => {
      if (a() === 2) throw new Error('bad effect');
    });
  });
  flushEffects(scope);
  expect(log).toEqual(['run 1']);
  batch(() => {
    a.set(5);
    a.set(2);
  });
  expect(() => flushEffects(scope)).toThrow('bad effect');
  expect(log).toEqual(['run 1', 'clean 1', 'run 2']);
  scope.deactivate();
  expect(log.at(-1)).toBe('clean 2');
  scope.activate();
  a.set(3);
  flushEffects(scope);
  expect(log.slice(-1)).toEqual(['run 3']);
  scope.dispose();
  expect(log.at(-1)).toBe('clean 3');
  a.set(4);
  expect(() => flushEffects(scope)).not.toThrow();
  expect(log.at(-1)).toBe('clean 3');
  expect(errors).toEqual([]);
  expect(() => effect(() => {})).toThrow('inside scope.run()');
  expect(() => scope.run(() => {})).toThrow('disposed');
});

test('A-08 CORE-08: the default schedule is a microtask and failures reach onError', async () => {
  const errors: unknown[] = [];
  const scope = createReactiveScope({ onError: (error) => errors.push(error) });
  scope.activate();
  const a = signal(0);
  const seen: number[] = [];
  scope.run(() => {
    effect(() => void seen.push(a()));
    effect(() => {
      if (a() === 1) throw new Error('late');
    });
  });
  await Promise.resolve();
  a.set(1);
  expect(seen).toEqual([0]);
  await Promise.resolve();
  expect(seen).toEqual([0, 1]);
  expect(errors.map(String)).toEqual(['Error: late']);
  scope.dispose();
});

test('A-09 TX-01: nested batches coalesce; reads see writes; a throw keeps writes and state', () => {
  const a = signal(0);
  const b = signal(0);
  const sum = computed(() => a() + b());
  const seen: number[] = [];
  sum.subscribe((value) => seen.push(value));
  const result = batch(() => {
    a.set(1);
    batch(() => b.set(2));
    expect(sum()).toBe(3);
    expect(seen).toEqual([]);
    return 'done';
  });
  expect(result).toBe('done');
  expect(seen).toEqual([3]);
  expect(() =>
    batch(() => {
      a.set(10);
      throw new Error('stop');
    }),
  ).toThrow('stop');
  expect(a()).toBe(10);
  expect(seen).toEqual([3, 12]);
  b.set(3);
  expect(seen).toEqual([3, 12, 13]);
  // When listeners fail too, nothing is dropped: both errors arrive together.
  const failing = a.subscribe(() => {
    throw new Error('listener');
  });
  let caught: unknown;
  try {
    batch(() => {
      a.set(11);
      throw new Error('callback');
    });
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(AggregateError);
  expect((caught as AggregateError).errors.map(String)).toEqual([
    'Error: callback',
    'Error: listener',
  ]);
  failing();
});

test('A-10: listeners run in subscription order; one failure does not stop the rest', () => {
  const a = signal(0);
  const order: string[] = [];
  a.subscribe(() => order.push('first'));
  a.subscribe(() => {
    throw new Error('listener');
  });
  a.subscribe(() => order.push('third'));
  expect(() => a.set(1)).toThrow('listener');
  expect(order).toEqual(['first', 'third']);
  // A listener that writes is settled in a later round of the same flush.
  const b = signal(0);
  const mirror = signal(0);
  b.subscribe((value) => mirror.set(value * 2));
  const seen: number[] = [];
  mirror.subscribe((value) => seen.push(value));
  b.set(4);
  expect(seen).toEqual([8]);
  const loop = signal(0);
  loop.subscribe((value) => loop.set(value + 1));
  expect(() => loop.set(1)).toThrow('exceeded 1000 rounds');
});

test('A-11 A-12 TX-02: stable snapshots and A -> B -> A publishes nothing', () => {
  const a = signal(1);
  const seen: number[] = [];
  a.subscribe((value) => seen.push(value));
  batch(() => {
    a.set(2);
    expect(a()).toBe(2);
    a.set(1);
  });
  expect(seen).toEqual([]);
  const list = signal([1, 2]);
  const snapshot = combine([list, a]);
  const first = snapshot();
  signal(0).set(1);
  expect(snapshot()).toBe(first);
  expect(a.asReadonly()).toBe(a.asReadonly());
  expect('set' in a.asReadonly()).toBe(false);
  expect(a.asReadonly()()).toBe(1);
});

test('A-13 CORE-11: a linked signal keeps a manual write until its source changes', () => {
  const options = signal(['a', 'b', 'c']);
  const choice = linkedSignal<string[], string>({
    source: options,
    computation: (list, previous) =>
      previous && list.includes(previous.value) ? previous.value : (list[0] as string),
  });
  expect(choice()).toBe('a');
  choice.set('b');
  expect(choice()).toBe('b');
  signal(0).set(1);
  expect(choice()).toBe('b');
  options.set(['b', 'c']);
  expect(choice()).toBe('b');
  options.set(['c', 'd']);
  expect(choice()).toBe('c');
  choice.update((value) => `${value}!`);
  expect(choice.peek()).toBe('c!');
  const seen: string[] = [];
  choice.subscribe((value) => seen.push(value));
  options.set(['z']);
  expect(seen).toEqual(['z']);
  expect(choice.asReadonly()()).toBe('z');
});

test('A-14 CORE-10/12: watch, select, combine and mergeSignals project the same graph', () => {
  const { scope } = scoped();
  const user = signal({ name: 'Ada', age: 36 });
  const other = signal(1);
  const name = select(user, (value) => value.name);
  let runs = 0;
  const upper = computed(() => {
    runs++;
    return name().toUpperCase();
  });
  upper.subscribe(() => {});
  runs = 0;
  user.set({ name: 'Ada', age: 37 });
  expect(runs).toBe(0);

  const label = combine([name, other], ([n, o]) => `${n}${o}`);
  expect(label()).toBe('Ada1');
  const merged = mergeSignals({ name, other });
  const first = merged();
  user.set({ name: 'Ada', age: 38 });
  expect(merged()).toBe(first);
  other.set(2);
  expect(merged()).toEqual({ name: 'Ada', other: 2 });

  const calls: [number, number | undefined][] = [];
  const cleaned: number[] = [];
  scope.run(() =>
    watch(
      other,
      (value, previous) => {
        user();
        calls.push([value, previous]);
        return () => cleaned.push(value);
      },
      { emitInitial: true },
    ),
  );
  flushEffects(scope);
  other.set(3);
  flushEffects(scope);
  // The callback's own read of `user` is not a dependency.
  user.set({ name: 'Bob', age: 1 });
  flushEffects(scope);
  expect(calls).toEqual([
    [2, undefined],
    [3, 2],
  ]);
  expect(cleaned).toEqual([2]);
  scope.dispose();
  expect(cleaned).toEqual([2, 3]);
});

test('CORE-13: scopes nest, final cleanup runs in reverse and activation rolls back', () => {
  const parent = createReactiveScope();
  const child = createReactiveScope({ parent });
  const log: string[] = [];
  child.onDispose(() => log.push('child a'));
  child.onDispose(() => log.push('child b'));
  parent.onDispose(() => log.push('parent'));
  parent.dispose();
  expect(log).toEqual(['parent', 'child b', 'child a']);
  expect(() => child.onActivate(() => {})).toThrow('disposed');

  const scope = createReactiveScope();
  scope.onActivate(() => () => log.push('stopped'));
  scope.onActivate(() => {
    throw new Error('start failed');
  });
  expect(() => scope.activate()).toThrow('start failed');
  expect(log.at(-1)).toBe('stopped');
  // A disposed child no longer holds a registration on its parent.
  const root = createReactiveScope();
  const leaf = createReactiveScope({ parent: root });
  let disposed = 0;
  leaf.onDispose(() => disposed++);
  leaf.dispose();
  root.dispose();
  expect(disposed).toBe(1);
});

interface Internal {
  subs: unknown;
  deps?: unknown;
}
function internal(node: ReadonlySignal<number>): Internal {
  const key = Object.getOwnPropertySymbols(node).find((k) => k.description === 'delta.node');
  return (node as unknown as Record<symbol, Internal>)[key as symbol] as Internal;
}

test('A-07 A-10 TX-07 B-03: random dynamic graphs match the reference and release every edge', () => {
  let delivered = 0;
  for (let trial = 1; trial <= 400; trial++) {
    const rnd = random(trial);
    const spec = graphSpec(rnd);
    const values = Array.from({ length: spec.sources }, () => rnd(10));
    const sources = values.map((value) => signal(value));
    const nodes: ReadonlySignal<number>[] = [...sources];
    for (const rule of spec.derived)
      nodes.push(
        computed(() => derive(rule, (index) => (nodes[index] as ReadonlySignal<number>)())),
      );
    const stops = new Map<number, () => void>();
    const last = new Map<number, number>();
    const fail = (message: string) => new Error(`seed ${trial}: ${message}`);
    const write = () => {
      const at = rnd(spec.sources);
      values[at] = rnd(10);
      (sources[at] as (typeof sources)[number]).set(values[at] as number);
    };
    for (let step = 0; step < 60; step++) {
      const action = rnd(10);
      const at = rnd(nodes.length);
      if (action < 4) write();
      else if (action < 5) batch(() => Array.from({ length: 1 + rnd(4) }, write));
      else if (action < 7 && !stops.has(at)) {
        last.set(at, reference(spec, values, at));
        stops.set(
          at,
          (nodes[at] as ReadonlySignal<number>).subscribe((value) => {
            delivered++;
            if (value !== reference(spec, values, at)) throw fail(`node ${at} delivered ${value}`);
            if (value === last.get(at)) throw fail(`node ${at} redelivered ${value}`);
            last.set(at, value);
          }),
        );
      } else if (action < 8 && stops.size) {
        const key = [...stops.keys()][rnd(stops.size)] as number;
        stops.get(key)?.();
        stops.delete(key);
      } else if ((nodes[at] as ReadonlySignal<number>)() !== reference(spec, values, at))
        throw fail(`node ${at} read a stale value`);
      // Every subscribed node has been told about every change.
      for (const [key, value] of last)
        if (stops.has(key) && value !== reference(spec, values, key))
          throw fail(`node ${key} missed a change`);
    }
    for (const stop of stops.values()) stop();
    for (const node of nodes)
      if (internal(node).subs) throw fail('an edge outlived its subscriber');
  }
  expect(delivered).toBeGreaterThan(1000);
});

test('ADR-26: the package has no dependencies and imports nothing from @joinbud', () => {
  const manifest = JSON.parse(readFileSync(`${import.meta.dir}/../package.json`, 'utf8'));
  expect(manifest.dependencies).toBeUndefined();
  expect(manifest.peerDependencies).toBeUndefined();
  for (const file of readdirSync(import.meta.dir, { recursive: true }) as string[]) {
    if (!file.endsWith('.ts') || file.endsWith('.test.ts')) continue;
    const source = readFileSync(`${import.meta.dir}/${file}`, 'utf8');
    expect(source.match(/from '(?!\.)[^']+'/g) ?? []).toEqual([]);
  }
});

test('equality follows Object.is for NaN and signed zero', () => {
  const value = signal(Number.NaN);
  const seen: number[] = [];
  value.subscribe((next) => seen.push(next));
  value.set(Number.NaN);
  expect(seen).toEqual([]);
  value.set(0);
  value.set(-0);
  expect(seen.map((next) => Object.is(next, -0))).toEqual([false, true]);
});

test('CORE-13: a watch and an effect restart cleanly in each active period', () => {
  const { scope } = scoped();
  const source = signal(1);
  const seen: [number, number | undefined][] = [];
  let runs = 0;
  scope.run(() => {
    watch(source, (value, previous) => void seen.push([value, previous]), { emitInitial: true });
    effect(() => {
      source();
      runs++;
    });
  });
  flushEffects(scope);
  source.set(2);
  flushEffects(scope);
  scope.deactivate();
  // Stopped: a write while inactive reaches nobody.
  source.set(3);
  flushEffects(scope);
  expect(runs).toBe(2);
  scope.activate();
  flushEffects(scope);
  // The new period starts from the current value with no previous one.
  expect(seen).toEqual([
    [1, undefined],
    [2, 1],
    [3, undefined],
  ]);
  expect(runs).toBe(3);
  source.set(4);
  flushEffects(scope);
  expect(seen.at(-1)).toEqual([4, 3]);
  expect(runs).toBe(4);
  scope.dispose();
});

test('§9.1 observe: an adapter is told about values, failures and recoveries alike', () => {
  const n = signal(1);
  const risky = computed(() => {
    if (n() < 0) throw new Error('negative');
    return n() % 2;
  });
  let told = 0;
  const stop = observe(risky, () => told++);
  n.set(3);
  expect(told).toBe(0);
  n.set(2);
  expect(told).toBe(1);
  // A failure does not throw from the write, and the observer is told.
  n.set(-1);
  expect(told).toBe(2);
  expect(() => risky()).toThrow('negative');
  n.set(4);
  expect(told).toBe(3);
  stop();
  n.set(5);
  expect(told).toBe(3);
});

// Kernel op-log for ports: random dynamic graphs, writes, batches, subscriptions and reads,
// with every node's value and every delivery after each step. Values come from the
// reference evaluator; deliveries are what this kernel delivered, checked against it.
type KernelStep =
  | { op: 'set'; source: number; value: number }
  | { op: 'batch'; sets: [number, number][] }
  | { op: 'subscribe' | 'unsubscribe' | 'read'; node: number };

function kernelLog(seed: number) {
  const rnd = random(seed);
  const spec = graphSpec(rnd);
  const values = Array.from({ length: spec.sources }, () => rnd(10));
  const initial = [...values];
  const sources = values.map((value) => signal(value));
  const nodes: ReadonlySignal<number>[] = [...sources];
  for (const rule of spec.derived)
    nodes.push(computed(() => derive(rule, (index) => (nodes[index] as ReadonlySignal<number>)())));
  const stops = new Map<number, () => void>();
  let delivered: [number, number][] = [];
  const steps: KernelStep[] = [];
  const expected: { values: number[]; delivered: [number, number][] }[] = [];
  for (let index = 0; index < 40; index++) {
    const action = rnd(10);
    const node = rnd(nodes.length);
    let step: KernelStep;
    if (action < 4) {
      const source = rnd(spec.sources);
      step = { op: 'set', source, value: rnd(10) };
    } else if (action < 5) {
      step = {
        op: 'batch',
        sets: Array.from(
          { length: 1 + rnd(4) },
          () => [rnd(spec.sources), rnd(10)] as [number, number],
        ),
      };
    } else if (action < 7 && !stops.has(node)) step = { op: 'subscribe', node };
    else if (action < 8 && stops.size)
      step = { op: 'unsubscribe', node: [...stops.keys()][rnd(stops.size)] as number };
    else step = { op: 'read', node };
    delivered = [];
    if (step.op === 'set') {
      values[step.source] = step.value;
      (sources[step.source] as WritableSignal<number>).set(step.value);
    } else if (step.op === 'batch') {
      const sets = step.sets;
      batch(() => {
        for (const [source, value] of sets) {
          values[source] = value;
          (sources[source] as WritableSignal<number>).set(value);
        }
      });
    } else if (step.op === 'subscribe') {
      const at = step.node;
      stops.set(
        at,
        (nodes[at] as ReadonlySignal<number>).subscribe((value) => delivered.push([at, value])),
      );
    } else if (step.op === 'unsubscribe') {
      stops.get(step.node)?.();
      stops.delete(step.node);
    } else
      expect((nodes[step.node] as ReadonlySignal<number>)()).toBe(
        reference(spec, values, step.node),
      );
    const now = nodes.map((_, at) => reference(spec, values, at));
    for (const [at, value] of delivered) expect(value).toBe(now[at] as number);
    steps.push(step);
    expected.push({ values: now, delivered: delivered.toSorted((a, b) => a[0] - b[0]) });
  }
  for (const stop of stops.values()) stop();
  return { sources: initial, derived: spec.derived, steps, expected };
}

test('conformance: the committed kernel op-log is current', () => {
  const path = `${import.meta.dir}/../conformance/kernel-v1.json`;
  const graphs = Array.from({ length: 30 }, (_, index) => kernelLog(20261222 + index));
  const file = `${JSON.stringify(
    {
      format: 'delta-kernel-conformance',
      version: 1,
      rule: 'Nodes 0..sources-1 are signals. Derived node k (index sources+k) is a computed of derived[k] = { picks, mod }: read node picks[0]; if its value is odd, visit picks in reverse order, else in order; sum the values read, stopping after the first value divisible by mod (that value included).',
      semantics:
        'A subscriber is told after each set, or once after each batch, when its value differs from the last value it was told or saw when it subscribed; subscribing delivers nothing. delivered lists [node, value] for the step, sorted by node.',
      graphs,
    },
    null,
    1,
  )}\n`;
  if (process.env.DELTA_WRITE_CONFORMANCE || !existsSync(path)) writeFileSync(path, file);
  expect(readFileSync(path, 'utf8')).toBe(file);
});

test('hostListener listens while its scope is active', () => {
  const scope = createReactiveScope();
  const host = new EventTarget();
  const ping = () => host.dispatchEvent(new Event('ping'));
  let heard = 0;
  const handler = () => void heard++;
  expect(() => hostListener(host, 'ping', handler)).toThrow('inside scope.run()');
  // The same handler twice: two listeners, stopped independently.
  const stop = scope.run(() => {
    hostListener(host, 'ping', handler, { capture: true });
    return hostListener(host, 'ping', handler, { capture: true });
  });
  ping();
  expect(heard).toBe(0);
  scope.activate();
  flushEffects(scope);
  ping();
  expect(heard).toBe(2);
  stop();
  ping();
  expect(heard).toBe(3);
  scope.deactivate();
  ping();
  expect(heard).toBe(3);
  scope.activate();
  flushEffects(scope);
  ping();
  expect(heard).toBe(4);
  scope.dispose();
  ping();
  expect(heard).toBe(4);
});

test('hostListener follows a signal target and tolerates a missing host', () => {
  const { scope, errors } = scoped();
  const [first, second] = [new EventTarget(), new EventTarget()];
  const target = signal<EventTarget | undefined>(undefined);
  const other = signal(0);
  const seen: unknown[] = [];
  scope.run(() => {
    hostListener(target, 'ping', (event: Event) => {
      other();
      seen.push(event.target);
    });
    // No such global here, as on a server.
    hostListener('window', 'resize', () => {});
  });
  const ping = () => {
    flushEffects(scope);
    for (const host of [first, second]) host.dispatchEvent(new Event('ping'));
  };
  ping();
  target.set(first);
  ping();
  target.set(second);
  ping();
  target.set(undefined);
  ping();
  expect(seen).toEqual([first, second]);
  expect(errors).toEqual([]);
  scope.dispose();
});
