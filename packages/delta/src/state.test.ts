import { expect, test } from 'bun:test';
import { atom, atomAction, atomDerive, createAtomStore } from './atoms';
import { computed, createReactiveScope, effect, flushEffects, signal } from './index';
import { resource } from './resource';
import { store } from './store';

function active() {
  const scope = createReactiveScope();
  scope.activate();
  return scope;
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
const settled = () => new Promise<void>((done) => setTimeout(done, 0));

test('A-16 UNI-03: field handles are stable and a write does not notify a sibling', () => {
  const invoice = store({
    customerId: 'C001',
    taxBasisPoints: 1800,
    preferences: { currency: 'INR', locale: 'en-IN' },
    lines: [{ sku: 'a', quantity: 1 }],
  });
  const taxRate = invoice.field('taxBasisPoints');
  const currency = invoice.field('preferences', 'currency');
  const locale = invoice.field('preferences', 'locale');
  const quantity = invoice.field('lines', 0, 'quantity');
  expect(invoice.field('taxBasisPoints')).toBe(taxRate);
  // Paths and written values are typed.
  // @ts-expect-error unknown property
  invoice.field('missing');
  const wrongType = () => {
    // @ts-expect-error wrong value type
    currency.set(1);
  };
  expect(wrongType).toBeFunction();
  expect(currency()).toBe('INR');
  expect(quantity()).toBe(1);

  const seen: string[] = [];
  invoice.field('customerId').subscribe((value) => seen.push(`customer ${value}`));
  locale.subscribe((value) => seen.push(`locale ${value}`));
  invoice.snapshot.subscribe(() => seen.push('snapshot'));
  const before = invoice.snapshot();
  taxRate.set(2000);
  currency.set('USD');
  quantity.update((value) => value + 1);
  // Only the whole-store observer saw those three writes.
  expect(seen).toEqual(['snapshot', 'snapshot', 'snapshot']);
  expect(invoice.snapshot()).toEqual({
    customerId: 'C001',
    taxBasisPoints: 2000,
    preferences: { currency: 'USD', locale: 'en-IN' },
    lines: [{ sku: 'a', quantity: 2 }],
  });
  // Copy-on-write: the old snapshot is untouched and unrelated branches are shared.
  expect(before.taxBasisPoints).toBe(1800);
  expect(before.lines[0]?.quantity).toBe(1);
  taxRate.set(2100);
  expect(invoice.snapshot().preferences).toBe(invoice.snapshot.peek().preferences);
  const shared = invoice.snapshot().lines;
  taxRate.set(2200);
  expect(invoice.snapshot().lines).toBe(shared);
  // An equal write changes nothing.
  seen.length = 0;
  const same = invoice.snapshot();
  taxRate.set(2200);
  invoice.patch({ customerId: 'C001' });
  expect(invoice.snapshot()).toBe(same);
  expect(seen).toEqual([]);
});

test('A-17: patch and root replacement reach the affected leaves only', () => {
  const model = store<{ a: { x: number; y: number }; b?: { z: number } }>({ a: { x: 1, y: 2 } });
  const x = model.field('a', 'x');
  const y = model.field('a', 'y');
  const z = model.field('b', 'z');
  const seen: string[] = [];
  x.subscribe((value) => seen.push(`x ${value}`));
  y.subscribe((value) => seen.push(`y ${value}`));
  z.subscribe((value) => seen.push(`z ${value}`));
  expect(z()).toBeUndefined();
  expect(() => z.set(1)).toThrow('no plain container');
  model.patch({ b: { z: 5 } });
  expect(seen).toEqual(['z 5']);
  model.replace({ a: { x: 1, y: 9 } });
  expect(seen).toEqual(['z 5', 'y 9', 'z undefined']);
  expect(() => store([] as never)).toThrow('plain object');
  expect(() => store(new Date() as never)).toThrow('plain object');
  expect(() => model.replace(null as never)).toThrow('plain object');
});

test('A-15 UNI-05: one descriptor has an independent value in each atom store', () => {
  const countAtom = atom(0);
  const doubleAtom = atomDerive((get) => get(countAtom) * 2);
  const reset = atomAction(({ get, set }, to: number) => {
    const previous = get(countAtom);
    set(countAtom, to);
    return previous;
  });
  const scope = createReactiveScope();
  const first = createAtomStore({ scope });
  const second = createAtomStore();
  const count = first.bind(countAtom);
  const double = first.bind(doubleAtom);
  expect(first.bind(countAtom)).toBe(count);
  count.set(3);
  expect(double()).toBe(6);
  expect(second.bind(countAtom)()).toBe(0);
  expect(second.bind(doubleAtom)()).toBe(0);
  const seen: number[] = [];
  double.subscribe((value) => seen.push(value));
  expect(first.run(reset, 5)).toBe(3);
  expect(seen).toEqual([10]);
  expect(Object.isFrozen(countAtom)).toBe(true);
  scope.dispose();
  expect(() => first.bind(countAtom)).toThrow('disposed');
  expect(second.bind(countAtom)()).toBe(0);
});

test('A-18: a resource cancels a superseded load and ignores its late result', async () => {
  const scope = active();
  const id = signal('C001');
  const loads: { id: string; aborted: () => boolean; done: ReturnType<typeof deferred<string>> }[] =
    [];
  const customer = scope.run(() =>
    resource({
      source: id,
      load(value, { abortSignal }) {
        const done = deferred<string>();
        loads.push({ id: value, aborted: () => abortSignal?.aborted === true, done });
        return done.promise;
      },
    }),
  );
  expect(customer.state()).toEqual({ status: 'loading', value: undefined, error: undefined });
  flushEffects(scope);
  expect(loads.map((load) => load.id)).toEqual(['C001']);
  id.set('C002');
  flushEffects(scope);
  expect(loads[0]?.aborted()).toBe(true);
  loads[0]?.done.resolve('stale');
  loads[1]?.done.resolve('Ada');
  await settled();
  expect(customer.state()).toEqual({ status: 'ready', value: 'Ada', error: undefined });
  expect(customer.value()).toBe('Ada');

  // Reload keeps the previous value while loading, and an error keeps it too.
  customer.reload();
  flushEffects(scope);
  expect(customer.state()).toEqual({ status: 'loading', value: 'Ada', error: undefined });
  loads[2]?.done.reject(new Error('offline'));
  await settled();
  expect(customer.state().status).toBe('error');
  expect(String(customer.state().error)).toBe('Error: offline');
  expect(customer.value()).toBe('Ada');

  // Disposing the owner cancels the load in flight; its result is dropped.
  customer.reload();
  flushEffects(scope);
  scope.dispose();
  expect(loads[3]?.aborted()).toBe(true);
  loads[3]?.done.resolve('late');
  await settled();
  expect(customer.state().status).toBe('loading');
  expect(customer.value()).toBe('Ada');
  expect(() => resource({ source: id, load: () => 1 })).toThrow('inside scope.run()');
});

test('A-18: a synchronous loader and a throwing loader settle without a promise', () => {
  const scope = active();
  const n = signal(2);
  const square = scope.run(() =>
    resource({
      source: n,
      load(value) {
        if (value < 0) throw new RangeError('negative');
        return value * value;
      },
    }),
  );
  flushEffects(scope);
  expect(square.state()).toEqual({ status: 'ready', value: 4, error: undefined });
  n.set(-1);
  flushEffects(scope);
  expect(square.state().status).toBe('error');
  expect(square.value()).toBe(4);
  scope.dispose();
});

test('A-20 UNI-01/02/06: one computed spans a field, an atom, a signal and a resource', async () => {
  const scope = active();
  const invoice = store({ taxBasisPoints: 1800 });
  const discountAtom = atom(0);
  const atoms = createAtomStore({ scope });
  const subtotal = signal(20_000);
  const rate = scope.run(() => resource({ source: () => 'INR', load: async () => 2 }));
  const taxRate = invoice.field('taxBasisPoints');
  const discount = atoms.bind(discountAtom);
  let runs = 0;
  const total = computed(() => {
    runs++;
    const base = subtotal() - discount();
    const tax = Math.round((base * taxRate()) / 10_000);
    return (base + tax) * (rate.value() ?? 1);
  });
  const seen: number[] = [];
  total.subscribe((value) => seen.push(value));
  expect(total()).toBe(23_600);
  flushEffects(scope);
  await settled();
  expect(seen).toEqual([47_200]);
  runs = 0;
  discount.set(500);
  taxRate.set(2000);
  subtotal.set(25_000);
  expect(seen).toEqual([47_200, 46_020, 46_800, 58_800]);
  expect(runs).toBe(3);
  scope.dispose();
});

test('A-19 UNI-04: disposing one feature scope leaves its parent and siblings running', () => {
  const root = active();
  const source = signal(0);
  const log: string[] = [];
  const feature = (name: string) => {
    const scope = createReactiveScope({ parent: root });
    scope.activate();
    scope.run(() => effect(() => void log.push(`${name} ${source()}`)));
    flushEffects(scope);
    return scope;
  };
  const a = feature('a');
  const b = feature('b');
  root.run(() => effect(() => void log.push(`root ${source()}`)));
  flushEffects(root);
  a.dispose();
  source.set(1);
  for (const scope of [a, b, root]) flushEffects(scope);
  expect(log).toEqual(['a 0', 'b 0', 'root 0', 'b 1', 'root 1']);
  root.dispose();
  source.set(2);
  flushEffects(b);
  expect(log).toHaveLength(5);
});

test('A-47 (SSR baseline): interleaved request scopes never see each other', async () => {
  const userAtom = atom('anonymous');
  const greetingAtom = atomDerive((get) => `hello ${get(userAtom)}`);
  async function request(user: string, delay: number) {
    const scope = active();
    const atoms = createAtomStore({ scope });
    const session = store({ user: 'anonymous', hits: 0 });
    const profile = scope.run(() =>
      resource({
        source: session.field('user'),
        load: (name) =>
          new Promise<string>((done) => setTimeout(() => done(`profile:${name}`), delay)),
      }),
    );
    atoms.bind(userAtom).set(user);
    session.patch({ user });
    flushEffects(scope);
    for (let i = 0; i < 5; i++) {
      await settled();
      session.field('hits').update((hits) => hits + 1);
    }
    await new Promise((done) => setTimeout(done, delay + 5));
    const result = {
      greeting: atoms.bind(greetingAtom)(),
      profile: profile.value(),
      hits: session.snapshot().hits,
    };
    scope.dispose();
    return result;
  }
  const results = await Promise.all(
    Array.from({ length: 20 }, (_, index) => request(`user${index}`, (index * 7) % 13)),
  );
  for (const [index, result] of results.entries())
    expect(result).toEqual({
      greeting: `hello user${index}`,
      profile: `profile:user${index}`,
      hits: 5,
    });
});

test('B-04 T-05: disposed scopes, effects and their signals are reclaimed', async () => {
  const count = 2_000;
  const refs: WeakRef<object>[] = [];
  const shared = signal(0);
  (() => {
    for (let i = 0; i < count; i++) {
      const scope = active();
      const local = signal(i);
      const sum = computed(() => shared() + local());
      scope.run(() => effect(() => void sum()));
      flushEffects(scope);
      refs.push(new WeakRef(sum), new WeakRef(scope));
      scope.dispose();
    }
  })();
  // A long-lived source must not pin the graphs that used to read it.
  await settled();
  Bun.gc(true);
  await settled();
  Bun.gc(true);
  const alive = refs.filter((ref) => ref.deref()).length;
  // A conservative stack scan keeps a handful alive whatever the count; a leak keeps all 4,000.
  expect(alive).toBeLessThan(count / 10);
  expect(shared()).toBe(0);
});
