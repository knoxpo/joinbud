import { expect, test } from 'bun:test';
import { atom, createAtomStore } from './atoms';
import { collection } from './collections/index';
import { batch, computed, createReactiveScope, effect, flushEffects, signal } from './index';
import { store } from './store';
import { transaction } from './transaction';

interface Line {
  id: string;
  quantity: number;
  department: string;
}
const setup = () => {
  const items = collection({
    key: (row: Line) => row.id,
    initial: [
      { id: 'A', quantity: 2, department: 'fabric' },
      { id: 'B', quantity: 1, department: 'trim' },
      { id: 'C', quantity: 4, department: 'fabric' },
    ],
  });
  const total = items.sum((row) => row.quantity);
  const groups = items.groupBy((row) => row.department).sum((row) => row.quantity);
  return { items, total, groups };
};

test('A-37 TX-03: reads inside see staged values; a commit publishes once', () => {
  const { items, total } = setup();
  const discount = signal(0);
  const net = computed(() => total() - discount());
  const seen: number[] = [];
  net.subscribe((value) => seen.push(value));
  const result = transaction(() => {
    items.patch('A', { quantity: 10 });
    expect(total()).toBe(15);
    discount.set(5);
    expect(net()).toBe(10);
    items.insert({ id: 'D', quantity: 1, department: 'dye' });
    expect(seen).toEqual([]);
    return net();
  });
  expect(result).toBe(11);
  expect(seen).toEqual([11]);
});

test('A-38 A-39 TX-03/05: a failed transaction restores everything and tells nobody', () => {
  const { items, total, groups } = setup();
  const invoice = store({ customer: 'C001', lines: 3 });
  const atoms = createAtomStore();
  const countAtom = atom(1);
  const count = atoms.bind(countAtom);
  const discount = signal(0);
  const before = {
    order: items.snapshot().map((row) => row.id),
    rows: items.snapshot(),
    state: invoice.snapshot(),
  };
  const seen: string[] = [];
  total.subscribe((value) => seen.push(`total ${value}`));
  discount.subscribe((value) => seen.push(`discount ${value}`));
  invoice.snapshot.subscribe(() => seen.push('invoice'));
  count.subscribe((value) => seen.push(`count ${value}`));
  items.subscribeDelta((set) => seen.push(`delta ${set.changes.length}`));
  groups.subscribeDelta((set) => seen.push(`groups ${set.changes.length}`));
  const scope = createReactiveScope();
  scope.activate();
  const effects: number[] = [];
  const untouched: number[] = [];
  scope.run(() => {
    effect(() => void effects.push(total()));
    effect(() => void untouched.push(count()));
  });
  flushEffects(scope);

  expect(() =>
    transaction(() => {
      discount.set(7);
      invoice.patch({ customer: 'C002' });
      invoice.field('lines').set(9);
      count.set(2);
      items.remove('A');
      items.patch('B', { quantity: 50, department: 'fabric' });
      items.insert({ id: 'Z', quantity: 3, department: 'dye' });
      items.replaceAll([{ id: 'Q', quantity: 1, department: 'x' }]);
      expect(total()).toBe(1);
      expect(groups.get('x')?.value).toBe(1);
      // The duplicate key is the failure; everything above is undone with it.
      items.insert({ id: 'Q', quantity: 2, department: 'x' });
    }),
  ).toThrow('Duplicate key Q');

  expect(seen).toEqual([]);
  expect([discount(), count(), total()]).toEqual([0, 1, 7]);
  expect(invoice.snapshot()).toBe(before.state);
  // Same row objects, in the original order.
  expect(items.snapshot().map((row) => row.id)).toEqual(before.order);
  expect(items.snapshot().every((row, index) => row === before.rows[index])).toBe(true);
  expect(
    groups
      .snapshot()
      .map((group) => [group.key, group.value])
      .sort(),
  ).toEqual([
    ['fabric', 6],
    ['trim', 1],
  ]);
  flushEffects(scope);
  // No effect ever sees a staged value. An effect whose inputs were touched runs once more
  // with the restored values (known limit, ADR-30); subscribers above were told nothing.
  expect(effects).toEqual([7, 7]);
  expect(untouched).toEqual([1, 1]);
  // The state is usable afterwards.
  items.patch('A', { quantity: 3 });
  expect(seen.sort()).toEqual(['delta 1', 'groups 1', 'total 8']);
  scope.dispose();
});

test('A-40 TX-04: nesting is rejected; batches inside and around a transaction are fine', () => {
  const { items, total, groups } = setup();
  const sets: string[][] = [];
  groups.subscribeDelta((set) =>
    sets.push(set.changes.map((change) => `${change.type} ${change.key}`)),
  );
  expect(() => transaction(() => transaction(() => 1))).toThrow('cannot be nested');
  const seen: number[] = [];
  total.subscribe((value) => seen.push(value));
  batch(() => {
    transaction(() => {
      batch(() => {
        items.remove('B');
        items.patch('A', { department: 'trim' });
      });
    });
    expect(seen).toEqual([]);
    items.insert({ id: 'D', quantity: 10, department: 'dye' });
  });
  expect(seen).toEqual([16]);
  // One coherent change set for the group move.
  expect(sets).toEqual([['update trim', 'update fabric', 'insert dye']]);
  // A failed transaction inside a batch undoes only its own writes.
  batch(() => {
    items.patch('D', { quantity: 20 });
    expect(() =>
      transaction(() => {
        items.clear();
        throw new Error('no');
      }),
    ).toThrow('no');
    expect(total()).toBe(26);
  });
  expect(seen).toEqual([16, 26]);
  expect(() => computed(() => transaction(() => 1))()).toThrow('cannot start a transaction');
});

test('A-41 TX-06: a derived error during a transaction commits as a recoverable error', () => {
  const items = collection({
    key: (row: Line) => row.id,
    initial: [{ id: 'A', quantity: 2, department: 'x' }],
  });
  const picky = items.sum((row) => {
    if (row.quantity < 0) throw new Error('negative');
    return row.quantity;
  });
  const plain = items.sum((row) => row.quantity);
  expect(picky()).toBe(2);
  transaction(() => items.patch('A', { quantity: -1 }));
  expect(plain()).toBe(-1);
  expect(() => picky()).toThrow('negative');
  transaction(() => items.patch('A', { quantity: 4 }));
  expect(picky()).toBe(4);
});

test('A-42 TX-08: an async callback is rolled back and rejected', () => {
  const value = signal(1);
  const seen: number[] = [];
  value.subscribe((next) => seen.push(next));
  expect(() =>
    transaction(async () => {
      value.set(2);
    }),
  ).toThrow('must be synchronous');
  expect(value()).toBe(1);
  expect(seen).toEqual([]);
  // The journal does not outlive the call.
  value.set(3);
  expect(() =>
    transaction(() => {
      value.set(4);
      throw new Error('again');
    }),
  ).toThrow('again');
  expect(value()).toBe(3);
});

test('TX-09: interleaved requests keep their own transactions; nothing spans an await', async () => {
  const tick = () => new Promise<void>((done) => setTimeout(done, 0));
  async function request(index: number) {
    const scope = createReactiveScope();
    scope.activate();
    const state = scope.run(() => ({
      balance: signal(100),
      items: collection({
        key: (row: Line) => row.id,
        initial: [{ id: 'A', quantity: index, department: 'x' }],
      }),
    }));
    const total = state.items.sum((row) => row.quantity);
    const seen: number[] = [];
    state.balance.subscribe((value) => seen.push(value));
    for (let round = 0; round < 5; round++) {
      await tick();
      transaction(() => {
        state.balance.update((value) => value + index);
        state.items.patch('A', { quantity: index + round });
      });
      await tick();
      // A write between transactions, while other requests run theirs, is never journaled.
      state.balance.update((value) => value + 1);
      await tick();
      expect(() =>
        transaction(() => {
          state.balance.set(-1);
          state.items.clear();
          throw new Error(`abort ${index}`);
        }),
      ).toThrow(`abort ${index}`);
      // An async callback is rejected and rolled back at once, not when its promise settles.
      expect(() =>
        transaction(async () => {
          state.balance.set(-2);
          await tick();
          state.balance.set(-3);
        }),
      ).toThrow('must be synchronous');
    }
    await tick();
    const result = {
      balance: state.balance(),
      total: total(),
      size: state.items.size(),
      seen: seen.length,
    };
    scope.dispose();
    return result;
  }
  const results = await Promise.all(Array.from({ length: 20 }, (_, index) => request(index)));
  for (const [index, result] of results.entries()) {
    // The async callback's write after its await lands later as a plain write: -3. Every
    // request sees only its own.
    expect(result.total).toBe(index + 4);
    expect(result.size).toBe(1);
    expect(result.balance).toBe(-3);
  }
});
