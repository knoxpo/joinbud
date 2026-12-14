import assert from 'node:assert/strict';
import { array, field, form, group } from '@joinbud/forms';

const shape = array(group({ id: field<number>(), quantity: field<number>() }));
interface Row {
  id: number;
  quantity: number;
}
const user = { source: 'user' } as const;
export async function arrayTrace() {
  const rows: Row[] = Array.from({ length: 1000 }, (_, id) => ({ id, quantity: 1 }));
  let pending = true;
  const validation = Promise.withResolvers<{
    issues: { message: string; path: (string | number)[] }[];
  }>();
  const start = performance.now();
  const doc = form({
    structure: shape,
    initialValue: () => rows,
    schema: {
      '~standard': {
        version: 1,
        vendor: 'array-trace',
        validate(input: unknown) {
          return pending
            ? validation.promise
            : { value: (input as Row[]).reduce((n, row) => n + row.quantity, 0) };
        },
      },
    },
  });
  const mountMs = performance.now() - start;
  try {
    const tracked = doc.at(731);
    tracked.fields.quantity.markTouched();
    tracked.fields.quantity.setValue(9, user);
    const before = performance.now(),
      stale = doc.validate();
    doc.move(731, 0, user);
    const added = doc.append({ id: 1000, quantity: 2 }, user);
    const removed = doc.at(500);
    doc.remove(removed.id, user);
    const values = doc.value().toReversed();
    doc.reconcile(values, { key: (row) => row.id, source: 'user' });
    validation.resolve({ issues: [{ message: 'Stale original index', path: [731, 'quantity'] }] });
    pending = false;
    const result = await stale;
    assert.equal(result.status, 'superseded');
    const current = await doc.validate();
    const traceMs = performance.now() - before;
    assert.equal(current.status, 'valid');
    assert.equal(current.value, 1009);
    assert(removed.isDisposed());
    assert.equal(doc.at(999), tracked);
    assert.equal(doc.at(0), added);
    assert(tracked.fields.quantity.touched() && tracked.fields.quantity.dirty());
    assert.equal(tracked.fields.quantity.errors().length, 0);
    assert.equal(doc.at(731).fields.quantity.errors().length, 0);
    return {
      mountMs,
      traceMs,
      output: [
        doc.value().length,
        current.value,
        tracked.value().id,
        added.value().id,
        result.status,
        tracked.fields.quantity.errors().length,
      ].join('|'),
    };
  } finally {
    doc.dispose();
  }
}

/** Fixed React-side data model for the same keyed actions and validation revision check. */
export async function arrayControl() {
  const start = performance.now();
  const handle = (id: number, quantity: number) => ({
    id,
    quantity,
    touched: false,
    dirty: false,
    disposed: false,
    issues: [] as string[],
  });
  const rows = Array.from({ length: 1000 }, (_, i) => handle(i, 1)),
    mountMs = performance.now() - start;
  const tracked = rows[731];
  tracked.touched = true;
  tracked.dirty = true;
  tracked.quantity = 9;
  const begin = performance.now(),
    revisionAtValidation = 0;
  let revision = revisionAtValidation;
  const validation = Promise.withResolvers<{ index: number; message: string }>();
  const stale = validation.promise.then((issue) => {
    if (revision !== revisionAtValidation) return 'superseded';
    rows[issue.index].issues.push(issue.message);
    return 'invalid';
  });
  rows.unshift(...rows.splice(731, 1));
  revision++;
  const added = handle(1000, 2);
  rows.push(added);
  revision++;
  const [removed] = rows.splice(500, 1);
  removed.disposed = true;
  revision++;
  const incoming = rows.map(({ id, quantity }) => ({ id, quantity })).reverse(),
    byId = new Map(rows.map((row) => [row.id, row]));
  const reconciled = incoming.map((row) => {
    const existing = byId.get(row.id);
    if (!existing) throw new Error('Missing key');
    existing.quantity = row.quantity;
    return existing;
  });
  rows.splice(0, rows.length, ...reconciled);
  revision++;
  validation.resolve({ index: 731, message: 'Stale original index' });
  const status = await stale,
    sum = rows.reduce((n, row) => n + row.quantity, 0),
    traceMs = performance.now() - begin;
  assert.equal(status, 'superseded');
  assert.equal(sum, 1009);
  assert.equal(rows[999], tracked);
  assert.equal(rows[0], added);
  assert(removed.disposed);
  assert(tracked.touched && tracked.dirty);
  assert.equal(rows[731].issues.length, 0);
  return {
    mountMs,
    traceMs,
    output: [rows.length, sum, tracked.id, added.id, status, tracked.issues.length].join('|'),
  };
}
