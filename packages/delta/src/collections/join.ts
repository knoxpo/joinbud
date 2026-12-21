// Indexed equijoin of the collection engine. Like core.ts: no reactivity.
import { type Key, type RecordChange, Table } from './core.js';

/**
 * One joined pair. `right` is undefined for a left-join row with no match.
 * @typeParam L - Left row type.
 * @typeParam R - Right row type.
 */
export interface Joined<L, R> {
  /** Row from the left collection. */
  readonly left: L;
  /** Matching row from the right collection, if any. */
  readonly right: R | undefined;
}

/**
 * Composite identity of a joined row: both row keys, or the left key alone for a placeholder.
 * @param left - Key of the left row.
 * @param right - Key of the right row; omitted for a placeholder.
 * @returns The joined row's key.
 */
export function joinKey(left: Key, right?: Key): string {
  return JSON.stringify(right === undefined ? [left] : [left, right]);
}

/**
 * Inner or left equijoin: one output row per (left row, right row) pair whose join values are
 * equal, so repeated join values multiply. With `outer`, a left row with no match appears once
 * with `right: undefined`; that placeholder leaves when a first match arrives and returns when
 * the last one goes.
 * Cost per change is the number of matching rows on the other side.
 */
export function join<L, LK extends Key, R, RK extends Key, J extends Key>(
  left: Table<L, LK>,
  right: Table<R, RK>,
  leftOn: (row: L) => J,
  rightOn: (row: R) => J,
  outer: boolean,
): Table<Joined<L, R>, string> {
  const leftBy = new Map<J, Set<LK>>();
  const rightBy = new Map<J, Set<RK>>();
  const add = <K>(index: Map<J, Set<K>>, on: J, key: K) => {
    let keys = index.get(on);
    if (!keys) {
      keys = new Set();
      index.set(on, keys);
    }
    keys.add(key);
  };
  const remove = <K>(index: Map<J, Set<K>>, on: J, key: K) => {
    const keys = index.get(on);
    if (keys?.delete(key) && !keys.size) index.delete(on);
  };
  return new Table<Joined<L, R>, string>({
    upstreams: [left, right],
    compute() {
      leftBy.clear();
      rightBy.clear();
      for (const [key, row] of right.rows) add(rightBy, rightOn(row), key);
      const rows = new Map<string, Joined<L, R>>();
      for (const [key, row] of left.rows) {
        const on = leftOn(row);
        add(leftBy, on, key);
        const matches = rightBy.get(on);
        if (matches)
          for (const match of matches)
            rows.set(joinKey(key, match), { left: row, right: right.rows.get(match) as R });
        else if (outer) rows.set(joinKey(key), { left: row, right: undefined });
      }
      return rows;
    },
    apply(table, change: RecordChange<L, LK> | RecordChange<R, RK>, from) {
      if (from === 0) {
        const { key, type } = change as RecordChange<L, LK>;
        const before =
          type === 'insert' ? undefined : { on: leftOn((change as { previous: L }).previous) };
        const after =
          type === 'remove' ? undefined : { on: leftOn((change as { current: L }).current) };
        if (before && (!after || after.on !== before.on)) {
          remove(leftBy, before.on, key);
          const matches = rightBy.get(before.on);
          if (matches) for (const match of matches) table.drop(joinKey(key, match));
          else if (outer) table.drop(joinKey(key));
        }
        if (!after) return;
        const row = (change as { current: L }).current;
        add(leftBy, after.on, key);
        const matches = rightBy.get(after.on);
        if (matches)
          for (const match of matches)
            table.put(joinKey(key, match), { left: row, right: right.rows.get(match) as R });
        else if (outer) table.put(joinKey(key), { left: row, right: undefined });
        return;
      }
      const { key, type } = change as RecordChange<R, RK>;
      const before =
        type === 'insert' ? undefined : { on: rightOn((change as { previous: R }).previous) };
      const after =
        type === 'remove' ? undefined : { on: rightOn((change as { current: R }).current) };
      if (before && (!after || after.on !== before.on)) {
        remove(rightBy, before.on, key);
        const lefts = leftBy.get(before.on);
        if (lefts)
          for (const match of lefts) {
            table.drop(joinKey(match, key));
            if (outer && !rightBy.has(before.on))
              table.put(joinKey(match), { left: left.rows.get(match) as L, right: undefined });
          }
      }
      if (!after) return;
      const row = (change as { current: R }).current;
      const first = !rightBy.has(after.on);
      add(rightBy, after.on, key);
      const lefts = leftBy.get(after.on);
      if (lefts)
        for (const match of lefts) {
          if (outer && first) table.drop(joinKey(match));
          table.put(joinKey(match, key), { left: left.rows.get(match) as L, right: row });
        }
    },
    same: (a, b) => a.left === b.left && a.right === b.right,
  });
}
