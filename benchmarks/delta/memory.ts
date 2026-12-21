/**
 * T-05: retained heap per row for a Delta collection and each operator built on it, at
 * 100,000 rows. Each figure is heap after building minus heap before, after forced
 * collections, divided by the row count; the best of 5 rounds (allocation noise only adds).
 *
 *   bun benchmarks/delta/memory.ts
 *   node --expose-gc benchmarks/delta/memory.ts
 *
 * An operator's figure is what it adds on top of an existing collection. "rows only" is the
 * plain array of row objects the collection is created from, for scale.
 */
import { writeFileSync } from 'node:fs';
import {
  collection,
  type WritableCollection,
} from '../../packages/delta/dist/collections/index.js';

const bun = (globalThis as { Bun?: { version: string; gc(force: boolean): void } }).Bun;
const nodeGc = (globalThis as { gc?: () => void }).gc;
if (!bun && !nodeGc) throw new Error('Run Node with --expose-gc');
const gc = () => {
  for (let i = 0; i < 3; i++) bun ? bun.gc(true) : nodeGc?.();
};
const runtime = bun ? `bun ${bun.version}` : `node ${process.versions.node}`;
const SIZE = 100_000;

interface Item {
  id: number;
  department: number;
  quantity: number;
  unitPriceMinor: number;
}
const rows = () =>
  Array.from({ length: SIZE }, (_, id) => ({
    id,
    department: id % 50,
    quantity: 1 + (id % 20),
    unitPriceMinor: 100 + (id % 977),
  }));
type Table = WritableCollection<Item, number>;
const amount = (item: Item) => item.quantity * item.unitPriceMinor;
// A global keeps the built structure reachable while the heap is read.
const keep = globalThis as { deltaHeld?: unknown };

// Bytes per row retained by `build`, which returns what must stay alive.
function retained(prepare: () => unknown, build: (prepared: never) => unknown): number {
  let best = Number.POSITIVE_INFINITY;
  for (let round = 0; round < 5; round++) {
    keep.deltaHeld = undefined;
    const prepared = prepare();
    gc();
    const before = process.memoryUsage().heapUsed;
    keep.deltaHeld = [prepared, build(prepared as never)];
    gc();
    best = Math.min(best, (process.memoryUsage().heapUsed - before) / SIZE);
  }
  return Math.round(best);
}
const table = () => collection({ key: (item: Item) => item.id, initial: rows() });
const departments = () =>
  collection({
    key: (row: { id: number; floor: number }) => row.id,
    initial: Array.from({ length: 50 }, (_, id) => ({ id, floor: id % 5 })),
  });
// Reading `size` builds a view.
const built = <V extends { size(): number }>(view: V) => {
  view.size();
  return view;
};

const report: Record<string, number> = {
  'rows only (plain array of objects)': retained(
    () => undefined,
    () => rows(),
  ),
  'collection, over its rows': retained(rows, (initial: Item[]) =>
    built(collection({ key: (item: Item) => item.id, initial })),
  ),
  'filter keeping every row': retained(table, (items: Table) =>
    built(items.filter((item) => item.quantity > 0)),
  ),
  'map to a number': retained(table, (items: Table) => built(items.map(amount))),
  'sum (one group)': retained(table, (items: Table) => {
    const sum = items.sum(amount);
    sum();
    return sum;
  }),
  'groupBy 50 groups, sum': retained(table, (items: Table) =>
    built(items.groupBy((item) => item.department).sum(amount)),
  ),
  min: retained(table, (items: Table) => {
    const min = items.min(amount);
    min();
    return min;
  }),
  sortBy: retained(table, (items: Table) => built(items.sortBy((a, b) => amount(a) - amount(b)))),
  'join, one match per row': retained(table, (items: Table) => {
    const other = departments();
    return [
      other,
      built(
        items.join(
          other,
          (item) => item.department,
          (row) => row.id,
        ),
      ),
    ];
  }),
  'row() handle subscribed, per row': retained(table, (items: Table) =>
    Array.from({ length: SIZE }, (_, id) => items.row(id).subscribe(() => {})),
  ),
  'subscribeRow, per row': retained(table, (items: Table) =>
    Array.from({ length: SIZE }, (_, id) => items.subscribeRow(id, () => {})),
  ),
};
console.log(`${runtime}: retained bytes per row at ${SIZE} rows`);
console.table(report);
writeFileSync(
  new URL(`./results/memory-${bun ? 'bun' : 'node'}.json`, import.meta.url),
  `${JSON.stringify({ runtime, rows: SIZE, bytesPerRow: report }, null, 2)}\n`,
);
