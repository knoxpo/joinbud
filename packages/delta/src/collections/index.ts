import {
  batch,
  cell,
  computed,
  journaling,
  onLiveness,
  poke,
  Reaction,
  type ReadonlySignal,
  signal,
  subscribed,
  tracking,
  untracked,
} from '../graph.js';
import { owned } from '../scope.js';
import {
  aggregate,
  filter,
  type Group,
  type Key,
  map,
  type RecordChange,
  Source,
  type Table,
} from './core.js';
import { type Joined, join } from './join.js';
import { extreme, limit, sortBy } from './ordered.js';

export type { Group, Key, RecordChange } from './core.js';
export { type Joined, joinKey } from './join.js';

/**
 * Net row changes between two committed states of one collection.
 * @typeParam D - Change type.
 */
export interface ChangeSet<D> {
  /** Revision the changes start from. */
  readonly fromRevision: number;
  /** Revision the changes lead to. */
  readonly toRevision: number;
  /** Net change per key, at most one per key. */
  readonly changes: readonly D[];
}

/**
 * Aggregates of a grouped collection: one row per group, keyed by the group.
 * @typeParam T - Row type.
 * @typeParam G - Group key type.
 */
export interface Grouped<T, G extends Key> {
  /**
   * Row count and exact safe-integer total per group; an overflowed total is `NaN`.
   * @param contribution - A row's addend.
   */
  sum(contribution: (row: T) => number): ReadonlyCollection<Group<G, number>, G>;
  /**
   * Row count and `bigint` total per group.
   * @param contribution - A row's addend.
   */
  sumBig(contribution: (row: T) => bigint): ReadonlyCollection<Group<G, bigint>, G>;
  /**
   * Row count and floating-point total per group. See `ReadonlyCollection.sumFloat`.
   * @param contribution - A row's addend.
   */
  sumFloat(contribution: (row: T) => number): ReadonlyCollection<Group<G, number>, G>;
  /** Row count per group; `value` is 0. */
  count(): ReadonlyCollection<Group<G, number>, G>;
}

/**
 * A live keyed view. Operators return further views maintained row by row; each belongs to
 * the scope running when it was created, or lives until `dispose()`.
 * Selectors and predicates must be pure functions of the row.
 * @typeParam T - Row type.
 * @typeParam K - Key type.
 */
export interface ReadonlyCollection<T, K extends Key> {
  /** Row count. */
  readonly size: ReadonlySignal<number>;
  /** Tracked array of rows; the same array until a row changes. O(n) to rebuild; do not mutate. */
  readonly snapshot: ReadonlySignal<readonly T[]>;
  /**
   * Untracked read of one row.
   * @param key - Key of the row.
   */
  get(key: K): T | undefined;
  /**
   * Tracked read of one row; `undefined` while absent.
   * @param key - Key of the row.
   */
  row(key: K): ReadonlySignal<T | undefined>;
  /**
   * Tracked read of one property of one row.
   * @typeParam P - Property name.
   * @param key - Key of the row.
   * @param property - Property to read.
   */
  field<P extends keyof T>(key: K, property: P): ReadonlySignal<T[P] | undefined>;
  /**
   * Be told, after the outermost batch, that one key's row changed, appeared or left; read it
   * with `get(key)`. The cheapest per-row subscription: no signal is created for the row.
   * For adapters and long lists; `row(key)` is the signal to use in computeds and effects.
   * @param key - Key of the row.
   * @param notify - Called after each change to the row.
   * @returns Idempotent unsubscribe.
   */
  subscribeRow(key: K, notify: () => void): () => void;
  /**
   * Net changes per key after each outermost batch.
   * @param listener - Receives each change set.
   * @returns Idempotent unsubscribe.
   */
  subscribeDelta(listener: (changes: ChangeSet<RecordChange<T, K>>) => void): () => void;
  /**
   * Rows satisfying `predicate`, in the order they entered the view.
   * @param predicate - Whether a row is kept.
   */
  filter(predicate: (row: T) => boolean): ReadonlyCollection<T, K>;
  /**
   * One projected row per row, under the same key.
   * @typeParam U - Projected row type.
   * @param project - Pure projection of a row.
   */
  map<U>(project: (row: T) => U): ReadonlyCollection<U, K>;
  /** Row count; the same signal as `size`. */
  count(): ReadonlySignal<number>;
  /**
   * Exact safe-integer total, 0 when empty. Reading it throws a RangeError on overflow.
   * @param contribution - A row's addend.
   */
  sum(contribution: (row: T) => number): ReadonlySignal<number>;
  /**
   * `bigint` total, 0n when empty.
   * @param contribution - A row's addend.
   */
  sumBig(contribution: (row: T) => bigint): ReadonlySignal<bigint>;
  /**
   * Total divided by count, `null` when empty.
   * @param contribution - A row's addend.
   */
  average(contribution: (row: T) => number): ReadonlySignal<number | null>;
  /**
   * Floating-point total: plain addition and subtraction, recomputed from every row each
   * 65,536 changes. Close to, never bit-identical with, a fresh `reduce`; non-finite
   * contributions make it non-finite.
   * @param contribution - A row's addend.
   */
  sumFloat(contribution: (row: T) => number): ReadonlySignal<number>;
  /**
   * Smallest selected value, `null` when empty. Removing the only smallest row rescans.
   * @typeParam V - Selected value type.
   * @param selector - A row's value to compare.
   */
  min<V extends number | string | bigint>(selector: (row: T) => V): ReadonlySignal<V | null>;
  /**
   * Largest selected value, `null` when empty.
   * @typeParam V - Selected value type.
   * @param selector - A row's value to compare.
   */
  max<V extends number | string | bigint>(selector: (row: T) => V): ReadonlySignal<V | null>;
  /**
   * Group rows by a primitive key.
   * @typeParam G - Group key type.
   * @param group - A row's group key.
   */
  groupBy<G extends Key>(group: (row: T) => G): Grouped<T, G>;
  /**
   * One row per distinct selected value, with the number of rows that have it.
   * @typeParam V - Selected value type.
   * @param selector - A row's value.
   */
  distinct<V extends Key>(selector: (row: T) => V): ReadonlyCollection<Group<V, number>, V>;
  /**
   * The same rows in `compare` order; ties are broken by key. `snapshot()` follows the order.
   * @param compare - Pure total order: negative when `left` sorts first.
   */
  sortBy(compare: (left: T, right: T) => number): ReadonlyCollection<T, K>;
  /**
   * `count` rows starting at `offset` of a sorted view. Reading it on an unsorted one throws.
   * @param count - Rows to keep.
   * @param offset - Rows to skip first. Defaults to 0.
   */
  limit(count: number, offset?: number): ReadonlyCollection<T, K>;
  /**
   * Inner equijoin: one row per pair with equal join values, keyed by `joinKey(leftKey, rightKey)`.
   * Repeated join values multiply.
   * @typeParam R - Row type of the other collection.
   * @typeParam RK - Key type of the other collection.
   * @typeParam J - Join value type.
   * @param other - Collection to join with.
   * @param on - Join value of a row here.
   * @param otherOn - Join value of a row in `other`.
   */
  join<R, RK extends Key, J extends Key>(
    other: ReadonlyCollection<R, RK>,
    on: (row: T) => J,
    otherOn: (row: R) => J,
  ): ReadonlyCollection<Joined<T, R>, string>;
  /**
   * Left equijoin: as `join`, plus one row with `right: undefined`, keyed by `joinKey(leftKey)`,
   * for each row here without a match.
   * @typeParam R - Row type of the other collection.
   * @typeParam RK - Key type of the other collection.
   * @typeParam J - Join value type.
   * @param other - Collection to join with.
   * @param on - Join value of a row here.
   * @param otherOn - Join value of a row in `other`.
   */
  leftJoin<R, RK extends Key, J extends Key>(
    other: ReadonlyCollection<R, RK>,
    on: (row: T) => J,
    otherOn: (row: R) => J,
  ): ReadonlyCollection<Joined<T, R>, string>;
  /** Stop maintaining this view and release its state. Views derived from it stop too. */
  dispose(): void;
}

/**
 * A collection that owns its rows. Keys are extracted from rows and never change.
 * @typeParam T - Row type.
 * @typeParam K - Key type.
 */
export interface WritableCollection<T, K extends Key> extends ReadonlyCollection<T, K> {
  /**
   * Add a row; an existing key is an error.
   * @param row - Row to add.
   */
  insert(row: T): void;
  /**
   * Add or replace a row.
   * @param row - Row to write.
   */
  upsert(row: T): void;
  /**
   * Replace an existing row; a missing key or a different extracted key is an error.
   * @param key - Key of the row.
   * @param row - Replacement row.
   */
  replace(key: K, row: T): void;
  /**
   * Shallow-merge into an existing row.
   * @param key - Key of the row.
   * @param changes - Properties to set.
   */
  patch(key: K, changes: Partial<T>): void;
  /**
   * Remove a row.
   * @param key - Key of the row.
   * @returns Whether it existed.
   */
  remove(key: K): boolean;
  /** Remove every row. */
  clear(): void;
  /**
   * Become exactly `rows`. All rows are validated before any change is applied.
   * @param rows - The new rows.
   */
  replaceAll(rows: Iterable<T>): void;
}

const ABSENT = Symbol('absent');

// Strict mode: a selector runs under this throwaway tracker, and any dependency it collects
// means the selector read a signal, whose later changes the operator would never see.
const probe = new Reaction(() => {});
function pure<A extends unknown[], R>(selector: (...rows: A) => R): (...rows: A) => R {
  return (...rows) => {
    const result = probe.track(() => selector(...rows));
    if (!probe.deps) return result;
    probe.dispose();
    probe.revive();
    throw new Error(
      'A collection selector read a signal. Selectors may depend on the row only: capture the value outside, or use a computed over snapshot()',
    );
  };
}
// Writing this first makes a mutation inside a computed fail before any row is touched.
const gate = signal(0);

class View<T, K extends Key> implements ReadonlyCollection<T, K> {
  private stop: (() => void) | undefined = undefined;
  protected closed = false;
  private readonly version = signal(0);
  // Bumped on insert and remove: what a read of an absent key depends on.
  private readonly structure = signal(0);
  // Bumped when the table or one upstream of it fails or recovers.
  private readonly health = signal(0);
  private readonly cells = new Map<K, ReadonlySignal<T | undefined>>();
  private readonly handles = new Map<K, ReadonlySignal<T | undefined>>();
  private readonly fields = new Map<K, Map<PropertyKey, ReadonlySignal<unknown>>>();
  private readonly listeners = new Set<(changes: ChangeSet<RecordChange<T, K>>) => void>();
  // Row state before the first change of the current batch; exists only while observed.
  private before: Map<K, T | typeof ABSENT> | undefined = undefined;
  private flushed = 0;
  private stopFlush: (() => void) | undefined = undefined;
  // `subscribeRow` listeners by key (one function, or a set once a key has several), and
  // those whose key changed in the current batch.
  private rowWatch: Map<K, (() => void) | Set<() => void>> | undefined = undefined;
  private told: ((() => void) | Set<() => void>)[] = [];
  private readonly children = new Set<{ dispose(): void }>();

  // Subscribers across every signal of this view, plus `subscribeDelta` listeners.
  private observers = 0;
  private releasing = false;
  private readonly observed = (live: boolean): void => {
    this.observers += live ? 1 : -1;
    if (this.observers || !this.derived || this.releasing) return;
    // Not at once: a remount or a branch switch brings a subscriber back within the tick.
    this.releasing = true;
    void Promise.resolve().then(() => {
      this.releasing = false;
      if (!this.observers && !this.closed) this.release();
    });
  };

  readonly size: ReadonlySignal<number> = this.watched(
    computed(() => {
      this.version();
      return this.live().rows.size;
    }),
  );
  readonly snapshot: ReadonlySignal<readonly T[]> = this.watched(
    computed(() => {
      this.version();
      const { rows, order } = this.live();
      // Not frozen: freezing a 100,000-element array costs 20 ms on JavaScriptCore.
      return order ? order.map((key) => rows.get(key) as T) : Array.from(rows.values());
    }),
  );

  constructor(
    protected readonly table: Table<T, K>,
    private readonly strict: boolean,
    // A derived view is released when its last subscriber leaves; a source never is.
    private readonly derived: boolean,
  ) {}

  private watched<S extends ReadonlySignal<unknown>>(target: S): S {
    // Unconditional: `size` and `snapshot` are created before the constructor has stored
    // whether this view is derived. A source's row handles never come through here.
    onLiveness(target, this.observed);
    return target;
  }

  // Drops this view's state and its hold on the table; the next read builds it again. The
  // health bump makes every signal of the view recompute then.
  private release(): void {
    this.stop?.();
    this.stop = undefined;
    this.cells.clear();
    this.handles.clear();
    this.fields.clear();
    this.health.update((n) => n + 1);
  }

  private check<A extends unknown[], R>(selector: (...rows: A) => R): (...rows: A) => R {
    return this.strict ? pure(selector) : selector;
  }

  // Subscribes to the table on first use, which builds a derived table from its upstream.
  private attach(): Table<T, K> {
    if (this.closed) throw new Error('Collection has been disposed');
    this.stop ??= untracked(() =>
      this.table.listen(
        (change) => this.apply(change),
        () => {
          this.health.update((n) => n + 1);
          // A failure or recovery concerns every watched row; the version bump gets the
          // flush that tells them.
          if (this.rowWatch?.size) {
            for (const watching of this.rowWatch.values()) this.told.push(watching);
            this.version.update((n) => n + 1);
          }
        },
      ),
    );
    return this.table;
  }

  // The table for a tracked read: a failed operator throws its error until it recovers.
  private live(): Table<T, K> {
    const table = this.attach();
    this.health();
    const failure = table.failure;
    if (failure) throw failure.error;
    return table;
  }

  private apply(change: RecordChange<T, K>): void {
    const { key, type } = change;
    if (this.before && !this.before.has(key))
      this.before.set(key, type === 'insert' ? ABSENT : change.previous);
    if (this.rowWatch) {
      const watching = this.rowWatch.get(key);
      if (watching) this.told.push(watching);
    }
    this.version.update((n) => n + 1);
    const held = this.cells.get(key);
    if (type === 'update') {
      if (held) poke(held, change.current);
      return;
    }
    this.structure.update((n) => n + 1);
    if (type === 'insert') {
      // A cell kept for its subscribers across a removal follows the key back in.
      if (held) poke(held, change.current);
      return;
    }
    if (held) {
      poke(held, undefined);
      if (!subscribed(held)) this.cells.delete(key);
    }
    this.handles.delete(key);
    this.fields.delete(key);
  }

  get(key: K): T | undefined {
    return this.attach().rows.get(key);
  }

  private read(key: K): T | undefined {
    const rows = this.live().rows;
    if (!rows.has(key)) {
      this.structure();
      return undefined;
    }
    let held = this.cells.get(key);
    if (!held) {
      held = this.make(rows.get(key));
      this.cells.set(key, held);
    }
    return held();
  }

  private make(row: T | undefined): ReadonlySignal<T | undefined> {
    const table = this.table;
    // Derived rows such as groups are rebuilt as new objects; an equal one is not a change.
    return this.derived
      ? cell(
          row,
          (left, right) =>
            left === right ||
            (left !== undefined && right !== undefined && table.equal(left, right)),
        )
      : cell(row);
  }

  row(key: K): ReadonlySignal<T | undefined> {
    if (!this.derived) {
      // A source row is its cell: one node, no computed in front of it. It cannot fail or be
      // released, which is what the computed is for on a derived view.
      let held = this.cells.get(key);
      if (held) return held;
      const rows = this.attach().rows;
      if (rows.has(key)) {
        held = this.make(rows.get(key));
        this.cells.set(key, held);
        return held;
      }
    }
    let handle = this.handles.get(key);
    if (handle) return handle;
    handle = this.watched(computed(() => this.read(key)));
    // Only present keys of a built view are cached, so probing absent keys retains nothing
    // and asking for a handle does not build the view.
    if (this.stop && this.table.rows.has(key)) this.handles.set(key, handle);
    return handle;
  }

  field<P extends keyof T>(key: K, property: P): ReadonlySignal<T[P] | undefined> {
    const cached = this.fields.get(key)?.get(property);
    if (cached) return cached as ReadonlySignal<T[P] | undefined>;
    if (!this.derived) this.attach();
    const handle = this.watched(computed(() => this.read(key)?.[property]));
    if (this.stop && this.table.rows.has(key)) {
      let byProperty = this.fields.get(key);
      if (!byProperty) {
        byProperty = new Map();
        this.fields.set(key, byProperty);
      }
      byProperty.set(property, handle);
    }
    return handle;
  }

  subscribeDelta(listener: (changes: ChangeSet<RecordChange<T, K>>) => void): () => void {
    const table = this.attach();
    if (!this.listeners.size) {
      this.before = new Map();
      this.flushed = table.revision;
      this.stopFlush ??= this.version.subscribe(() => this.flush());
    }
    this.listeners.add(listener);
    this.observed(true);
    return () => {
      if (!this.listeners.delete(listener)) return;
      this.observed(false);
      if (this.listeners.size) return;
      this.before = undefined;
      this.idle();
    };
  }

  // The flush listener exists only while a delta or row listener needs it.
  private idle(): void {
    if (this.listeners.size || this.rowWatch?.size) return;
    this.stopFlush?.();
    this.stopFlush = undefined;
  }

  subscribeRow(key: K, notify: () => void): () => void {
    let watch = this.rowWatch;
    if (!watch) {
      this.attach();
      watch = this.rowWatch = new Map();
      this.stopFlush ??= this.version.subscribe(() => this.flush());
    }
    const current = watch.get(key);
    if (current === undefined) watch.set(key, notify);
    else if (typeof current === 'function') watch.set(key, new Set([current, notify]));
    else current.add(notify);
    // A source is never released, so only a derived view counts its row subscribers.
    if (this.derived) this.observed(true);
    return () => this.unwatch(key, notify);
  }

  private unwatch(key: K, notify: () => void): void {
    const watch = this.rowWatch;
    const now = watch?.get(key);
    if (now === undefined || !watch) return;
    if (now === notify) watch.delete(key);
    else if (typeof now === 'function' || !now.delete(notify)) return;
    else if (now.size === 1) watch.set(key, now.values().next().value as () => void);
    if (this.derived) this.observed(false);
    if (!watch.size) {
      this.rowWatch = undefined;
      this.idle();
    }
  }

  private flush(): void {
    const told = this.told;
    if (told.length) {
      this.told = [];
      for (const watching of told) {
        if (typeof watching === 'function') watching();
        else for (const notify of [...watching]) notify();
      }
    }
    const before = this.before;
    if (!before) return;
    const rows = this.table.rows;
    const changes: RecordChange<T, K>[] = [];
    for (const [key, previous] of before) {
      const present = rows.has(key);
      const current = rows.get(key) as T;
      if (previous === ABSENT) {
        if (present) changes.push({ type: 'insert', key, current });
      } else if (!present) changes.push({ type: 'remove', key, previous });
      else if (!this.table.equal(previous, current))
        changes.push({ type: 'update', key, previous, current });
    }
    before.clear();
    const set = { fromRevision: this.flushed, toRevision: this.table.revision, changes };
    this.flushed = set.toRevision;
    if (changes.length) for (const listener of [...this.listeners]) listener(set);
  }

  private derive<U, J extends Key>(table: Table<U, J>): View<U, J> {
    if (this.closed) throw new Error('Collection has been disposed');
    if (tracking())
      throw new Error(
        'Create collection operators outside computed, effect and watch callbacks: one created there is rebuilt on every run',
      );
    const view = new View(table, this.strict, true);
    this.children.add(view);
    owned(() => view.dispose());
    return view;
  }

  filter(predicate: (row: T) => boolean): ReadonlyCollection<T, K> {
    return this.derive(filter(this.table, this.check(predicate)));
  }

  map<U>(project: (row: T) => U): ReadonlyCollection<U, K> {
    return this.derive(map(this.table, this.check(project)));
  }

  count(): ReadonlySignal<number> {
    return this.size;
  }

  private total<V extends number | bigint>(
    contribution: (row: T) => V,
    mode: 'int' | 'big' | 'float',
  ): ReadonlySignal<Group<0, V> | undefined> {
    return this.derive(aggregate(this.table, () => 0 as const, this.check(contribution), mode)).row(
      0,
    );
  }

  sum(contribution: (row: T) => number): ReadonlySignal<number> {
    const total = this.total(contribution, 'int');
    return computed(() => {
      const value = total()?.value ?? 0;
      if (Number.isNaN(value)) throw new RangeError('sum is outside the safe integer range');
      return value;
    });
  }

  sumBig(contribution: (row: T) => bigint): ReadonlySignal<bigint> {
    const total = this.total(contribution, 'big');
    return computed(() => total()?.value ?? 0n);
  }

  average(contribution: (row: T) => number): ReadonlySignal<number | null> {
    const total = this.total(contribution, 'int');
    return computed(() => {
      const group = total();
      if (!group) return null;
      if (Number.isNaN(group.value))
        throw new RangeError('average is outside the safe integer range');
      return group.value / group.count;
    });
  }

  sumFloat(contribution: (row: T) => number): ReadonlySignal<number> {
    const total = this.total(contribution, 'float');
    return computed(() => total()?.value ?? 0);
  }

  private extreme<V extends number | string | bigint>(selector: (row: T) => V, direction: 1 | -1) {
    const found = this.derive(extreme(this.table, this.check(selector), direction)).row(0);
    return computed(() => found()?.value ?? null);
  }

  min<V extends number | string | bigint>(selector: (row: T) => V): ReadonlySignal<V | null> {
    return this.extreme(selector, 1);
  }

  max<V extends number | string | bigint>(selector: (row: T) => V): ReadonlySignal<V | null> {
    return this.extreme(selector, -1);
  }

  groupBy<G extends Key>(group: (row: T) => G): Grouped<T, G> {
    const by = this.check(group);
    const grouped = <V extends number | bigint>(
      contribution: ((row: T) => V) | undefined,
      mode: 'int' | 'big' | 'float',
    ) => this.derive(aggregate(this.table, by, contribution && this.check(contribution), mode));
    return {
      sum: (contribution) => grouped(contribution, 'int'),
      sumBig: (contribution) => grouped(contribution, 'big'),
      sumFloat: (contribution) => grouped(contribution, 'float'),
      count: () => grouped<number>(undefined, 'int'),
    };
  }

  distinct<V extends Key>(selector: (row: T) => V): ReadonlyCollection<Group<V, number>, V> {
    return this.groupBy(selector).count();
  }

  sortBy(compare: (left: T, right: T) => number): ReadonlyCollection<T, K> {
    return this.derive(sortBy(this.table, this.check(compare)));
  }

  limit(count: number, offset?: number): ReadonlyCollection<T, K> {
    return this.derive(limit(this.table, count, offset));
  }

  private joined<R, RK extends Key, J extends Key>(
    other: ReadonlyCollection<R, RK>,
    on: (row: T) => J,
    otherOn: (row: R) => J,
    outer: boolean,
  ): ReadonlyCollection<Joined<T, R>, string> {
    if (!(other instanceof View)) throw new TypeError('join needs a Delta collection');
    const table = (other as View<R, RK>).table;
    return this.derive(join(this.table, table, this.check(on), this.check(otherOn), outer));
  }

  join<R, RK extends Key, J extends Key>(
    other: ReadonlyCollection<R, RK>,
    on: (row: T) => J,
    otherOn: (row: R) => J,
  ): ReadonlyCollection<Joined<T, R>, string> {
    return this.joined(other, on, otherOn, false);
  }

  leftJoin<R, RK extends Key, J extends Key>(
    other: ReadonlyCollection<R, RK>,
    on: (row: T) => J,
    otherOn: (row: R) => J,
  ): ReadonlyCollection<Joined<T, R>, string> {
    return this.joined(other, on, otherOn, true);
  }

  dispose(): void {
    if (this.closed) return;
    this.closed = true;
    for (const child of this.children) child.dispose();
    this.children.clear();
    this.stopFlush?.();
    this.listeners.clear();
    this.before = undefined;
    this.stop?.();
    this.cells.clear();
    this.handles.clear();
    this.fields.clear();
    // Cached values of this view's signals must not outlive it.
    this.health.update((n) => n + 1);
  }
}

class Collection<T, K extends Key> extends View<T, K> implements WritableCollection<T, K> {
  declare protected readonly table: Source<T, K>;

  private write<R>(change: (source: Source<T, K>) => R, removes = false): R {
    if (this.closed) throw new Error('Collection has been disposed');
    gate.set(gate.peek() + 1);
    const log = journaling();
    if (!log) return this.commit(change);
    // In a transaction: record how to reverse each row change. Putting a removed row back
    // appends it, so before the first mutation that can remove, remember the order too.
    // ponytail: that copy is O(rows), once per collection per transaction; a transaction of
    // inserts and patches never pays it.
    const source = this.table;
    if (removes && this.ordered !== log) {
      this.ordered = log;
      const keys = [...source.rows.keys()];
      log.push(() => source.reorder(keys));
    }
    const stop = source.listen((done) =>
      log.push(() =>
        this.commit(() => {
          if (done.type === 'insert') source.drop(done.key);
          else source.put(done.key, done.previous);
        }),
      ),
    );
    try {
      return this.commit(change);
    } finally {
      stop();
    }
  }
  private ordered: object | undefined = undefined;
  // One batch per mutation; selectors run by operators must not subscribe the caller.
  private commit<R>(change: (source: Source<T, K>) => R): R {
    return batch(() => untracked(() => change(this.table)));
  }
  insert(row: T): void {
    this.write((source) => source.insert(row));
  }
  upsert(row: T): void {
    this.write((source) => source.upsert(row));
  }
  replace(key: K, row: T): void {
    this.write((source) => source.replace(key, row));
  }
  patch(key: K, changes: Partial<T>): void {
    this.write((source) => source.patch(key, changes));
  }
  remove(key: K): boolean {
    return this.write((source) => source.remove(key), true);
  }
  clear(): void {
    this.write((source) => source.clear(), true);
  }
  replaceAll(rows: Iterable<T>): void {
    this.write((source) => source.replaceAll(rows), true);
  }
}

/**
 * Create a keyed in-memory collection owned by the running scope, if any.
 * @typeParam T - Row.
 * @typeParam K - Key: string or finite number.
 * @param options - `key` extracts a row's immutable key; `initial` rows must have unique keys.
 *   `strict` makes every operator of this collection and of the views derived from it fail
 *   when a selector or predicate reads a signal. Costs about 10 ns per selector call:
 *   unmeasurable per update, up to 30% on the first build of a large view.
 * @returns The collection.
 */
export function collection<T, K extends Key>(options: {
  key: (row: T) => K;
  initial?: Iterable<T>;
  strict?: boolean;
}): WritableCollection<T, K> {
  const result = new Collection<T, K>(
    new Source(options.key, options.initial),
    options.strict === true,
    false,
  );
  owned(() => result.dispose());
  return result;
}
