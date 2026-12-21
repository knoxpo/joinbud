// Ordered operators of the collection engine. Like core.ts: no reactivity, plain state machines.
import { type Group, type Key, type RecordChange, Table } from './core.js';

// Total order over keys, the tie-breaker of every sort: numbers before strings, then natural.
function keyOrder(left: Key, right: Key): number {
  if (typeof left !== typeof right) return typeof left === 'number' ? -1 : 1;
  return left < right ? -1 : left > right ? 1 : 0;
}

/**
 * The rows of `upstream` in `compare` order, ties broken by key so the order is total and
 * deterministic. `compare` must be a pure total order over rows.
 */
export function sortBy<T, K extends Key>(
  upstream: Table<T, K>,
  compare: (left: T, right: T) => number,
): Table<T, K> {
  const order: K[] = [];
  const table: Table<T, K> = new Table<T, K>({
    upstreams: [upstream],
    order,
    compute() {
      const entries = [...upstream.rows].sort(
        (a, b) => compare(a[1], b[1]) || keyOrder(a[0], b[0]),
      );
      order.length = 0;
      for (const entry of entries) order.push(entry[0]);
      return new Map(entries);
    },
    // ponytail: binary search then Array.splice, which shifts O(n) keys. Fast in practice to
    // ~100,000 rows (measured in the ledger); a balanced tree if larger sorted views appear.
    apply(_, change: RecordChange<T, K>) {
      const { key } = change;
      // First index whose row sorts at or after (row, key). Rows are this table's own, so
      // during an update every other key still has the row it was sorted by.
      const locate = (row: T) => {
        let low = 0;
        let high = order.length;
        while (low < high) {
          const middle = (low + high) >>> 1;
          const other = order[middle] as K;
          const side = compare(table.rows.get(other) as T, row) || keyOrder(other, key);
          if (side < 0) low = middle + 1;
          else high = middle;
        }
        return low;
      };
      if (change.type !== 'insert') {
        if (change.type === 'update' && compare(change.previous, change.current) === 0)
          return table.put(key, change.current);
        const at = locate(change.previous);
        if (order[at] !== key) throw new Error('sortBy comparator is not a consistent total order');
        order.splice(at, 1);
        if (change.type === 'remove') return void table.drop(key);
      }
      order.splice(locate(change.current), 0, key);
      table.put(key, change.current);
    },
  });
  return table;
}

/**
 * `count` rows of an ordered table starting at `offset`, in its order.
 */
export function limit<T, K extends Key>(
  upstream: Table<T, K>,
  count: number,
  offset = 0,
): Table<T, K> {
  if (!Number.isInteger(count) || count < 0 || !Number.isInteger(offset) || offset < 0)
    throw new RangeError('limit and offset are non-negative integers');
  const order: K[] = [];
  return new Table<T, K>({
    upstreams: [upstream],
    order,
    compute() {
      const source = upstream.order;
      if (!source) throw new Error('limit needs an ordered collection: call sortBy first');
      order.length = 0;
      const rows = new Map<K, T>();
      for (let index = offset; index < offset + count && index < source.length; index++) {
        const key = source[index] as K;
        order.push(key);
        rows.set(key, upstream.rows.get(key) as T);
      }
      return rows;
    },
    // ponytail: rebuilds the window (O(count)) after every upstream change and emits only
    // what differs. A rank-aware index would skip changes outside the window.
    apply(table) {
      table.reconcile();
    },
  });
}

/**
 * The smallest (`direction` 1) or largest (-1) selected value and how many rows have it, as a
 * single row under key 0; no row when `upstream` is empty.
 */
export function extreme<T, K extends Key, V extends number | string | bigint>(
  upstream: Table<T, K>,
  selector: (row: T) => V,
  direction: 1 | -1,
): Table<Group<0, V>, 0> {
  const better = (left: V, right: V) => (direction === 1 ? left < right : left > right);
  return new Table<Group<0, V>, 0>({
    upstreams: [upstream],
    compute() {
      let found: { key: 0; count: number; value: V } | undefined;
      for (const row of upstream.rows.values()) {
        const value = selector(row);
        if (!found || better(value, found.value)) found = { key: 0, count: 1, value };
        else if (value === found.value) found.count++;
      }
      return new Map(found ? [[0, found]] : []);
    },
    // ponytail: removing the only row that holds the extreme rescans every row. Keep a count
    // of ties so that is the only case; sortBy(...).limit(1) is the O(log n) alternative.
    apply(table, change: RecordChange<T, K>) {
      const leaving = change.type === 'insert' ? undefined : { value: selector(change.previous) };
      const arriving = change.type === 'remove' ? undefined : { value: selector(change.current) };
      const current = table.rows.get(0);
      if (!current) return table.reconcile();
      let { count, value } = current;
      if (leaving && leaving.value === value && --count === 0) return table.reconcile();
      if (arriving) {
        if (better(arriving.value, value)) {
          value = arriving.value;
          count = 1;
        } else if (arriving.value === value) count++;
      }
      if (count !== current.count || value !== current.value)
        table.put(0, { key: 0, count, value });
    },
    same: (left, right) => left.count === right.count && left.value === right.value,
  });
}
