import { expect, test } from 'bun:test';
import {
  array,
  type ChoiceEntry,
  field,
  form,
  group,
  nullable,
  record,
  subform,
  tuple,
  validateWith,
  variant,
} from '@joinbud/forms';
import type { FieldDraft } from '@joinbud/forms/react';
import type { StandardSchemaV1 } from '@standard-schema/spec';
import * as z from 'zod';
import { REGISTER_DRAFT } from '../dist/tree.js';

function schema<I, O>(
  validate: StandardSchemaV1<I, O>['~standard']['validate'],
): StandardSchemaV1<I, O> {
  return { '~standard': { version: 1, vendor: 'deferred-test', validate } };
}
function deferred<T>() {
  let finish!: (v: T) => void, fail!: (e: Error) => void;
  const promise = new Promise<T>((ok, bad) => {
    finish = ok;
    fail = bad;
  });
  return { promise, finish, fail };
}

test('A-13 and A-19 recursive structures, atomic arrays, reserved property names and independent subforms', () => {
  const address = group({ value: field<string>(), reset: field<number>() });
  const structure = group({
    value: array(array(field<number>())),
    reset: field<string[]>(),
    constructor: record(field<number>()),
    billing: subform(address),
    shipping: subform(address),
    details: nullable(address),
    pair: tuple([field<string>(), field<number>()]),
    branch: variant('kind', {
      a: group({ kind: field<'a'>(), count: field<number>() }),
      b: group({ kind: field<'b'>(), name: field<string>() }),
    }),
  });
  const start = {
    value: [[]],
    reset: ['a'],
    constructor: {},
    billing: { value: 'x', reset: 1 },
    shipping: { value: 'x', reset: 1 },
    details: null,
    pair: ['x', 4] as [string, number],
    branch: { kind: 'a' as const, count: 2 },
  };
  const doc = form({ structure, initialValue: () => start });
  doc.fields.value.at(0).append(3);
  expect(doc.fields.value.value()).toEqual([[3]]);
  expect('append' in doc.fields.reset).toBe(false);
  const prototypeKey = '__proto__';
  doc.fields.constructor.put(prototypeKey, 9);
  expect(doc.fields.constructor.controls()[prototypeKey].value()).toBe(9);
  doc.fields.billing.fields.value.setValue('changed');
  expect(doc.fields.shipping.fields.value.value()).toBe('x');
  doc.fields.details.setValue({ value: 'present', reset: 1 });
  const current = doc.fields.details.branch();
  expect(current?.fields.value.value()).toBe('present');
  doc.fields.details.setValue(null);
  expect(current?.isDisposed()).toBe(true);
  doc.fields.branch.setValue({ kind: 'b', name: 'branch B' });
  expect(doc.fields.branch.branch().value()).toEqual({ kind: 'b', name: 'branch B' });
  expect(doc.fields.pair.controls()[1].value()).toBe(4);
  doc.dispose();
});

test('A-14 and A-15 preserve row handles on move and reconcile, and reconstruct disposed baseline IDs on reset', () => {
  const structure = array(group({ key: field<string>(), qty: field<number>() }));
  const doc = form({
    structure,
    initialValue: () => [
      { key: 'A', qty: 1 },
      { key: 'B', qty: 2 },
    ],
  });
  const a = doc.at(0),
    b = doc.at(1),
    seen: number[] = [];
  b.fields.qty.value.subscribe((n) => seen.push(n));
  b.fields.qty.markTouched();
  b.fields.qty.setValue(3, { source: 'user' });
  doc.move(1, 0, { source: 'user' });
  expect(doc.at(0)).toBe(b);
  doc.swap(0, 1);
  expect(doc.at(1).touched()).toBe(true);
  const added = doc.prepend({ key: 'C', qty: 5 });
  doc.reconcile(
    [
      { key: 'B', qty: 4 },
      { key: 'A', qty: 1 },
    ],
    { key: (v) => v.key },
  );
  expect(added.isDisposed()).toBe(true);
  expect(doc.at(0)).toBe(b);
  expect(doc.at(1)).toBe(a);
  expect(() =>
    doc.reconcile(
      [
        { key: 'A', qty: 8 },
        { key: 'A', qty: 9 },
      ],
      { key: (v) => v.key },
    ),
  ).toThrow('Duplicate');
  expect(doc.at(0)).toBe(b);
  doc.remove(b.id);
  expect(b.isDisposed()).toBe(true);
  doc.reset();
  const fresh = doc.at(1);
  expect(fresh.id).toBe(b.id);
  expect(fresh).not.toBe(b);
  expect(() => b.fields.qty.setValue(99)).toThrow('FORM_NODE_DISPOSED');
  expect(() => b.value.subscribe(() => {})).toThrow('FORM_NODE_DISPOSED');
  fresh.fields.qty.setValue(7);
  expect(seen).toEqual([3, 4]);
  expect(doc.at(0)).toBe(a);
  expect(doc.dirty()).toBe(false);
  expect(doc.touched()).toBe(false);
  doc.dispose();
});

test('metadata distinguishes a user revert, program data load, accepted save, disabled data and reset', () => {
  const doc = form({
    initialValue: () => ({ n: 1, other: 5 }),
    structure: group({ n: field<number>(), other: field<number>() }),
  });
  const n = doc.fields.n;
  n.setValue(2, { source: 'user' });
  n.setValue(1, { source: 'user' });
  n.markTouched();
  expect([doc.dirty(), doc.modified(), doc.touched()]).toEqual([true, false, true]);
  doc.patchValue({ other: 9 });
  expect(doc.modified()).toBe(true);
  doc.commitBaseline();
  expect([doc.dirty(), doc.modified(), doc.touched()]).toEqual([false, false, true]);
  n.setDisabled(true);
  expect(doc.value().n).toBe(1);
  n.setReadonly(true);
  n.setHidden(true);
  expect(n.status()).toBe('disabled');
  doc.reset();
  expect(n.disabled()).toBe(false);
  expect(doc.touched()).toBe(false);
  expect(doc.value()).toEqual({ n: 1, other: 9 });
  doc.dispose();
});

test('A-16 stale positional issues never reach a reordered row or clear a newer pending run', async () => {
  const attempts = [
    deferred<StandardSchemaV1.Result<string[]>>(),
    deferred<StandardSchemaV1.Result<string[]>>(),
  ];
  let idx = 0;
  const doc = form({
    initialValue: () => ['A', 'B'],
    structure: array(field<string>()),
    schema: schema<string[], string[]>(() => attempts[idx++].promise),
  });
  const old = doc.validate();
  doc.move(0, 1);
  const next = doc.validate();
  const row = doc.at(0);
  expect(doc.pending()).toBe(true);
  attempts[0].fail(Error('obsolete'));
  expect((await old).status).toBe('superseded');
  expect(doc.pending()).toBe(true);
  attempts[1].finish({ issues: [{ message: 'B is invalid', path: [0] }] });
  expect((await next).status).toBe('invalid');
  expect(row.errors()[0].message).toBe('B is invalid');
  expect(doc.at(1).errors()).toEqual([]);
  expect(doc.pending()).toBe(false);
  doc.dispose();
});

test('A-16 exceptions, siblings, cancellation and timeouts yield blocking or unvalidated states', async () => {
  const failing = validateWith(
    field<string>(),
    schema(() => {
      throw Error('service unavailable');
    }),
  );
  const invalid = validateWith(
    field<string>(),
    schema(async () => ({ issues: [{ message: 'sibling issue' }] })),
  );
  const doc = form({
    structure: group({ a: failing, b: invalid }),
    initialValue: () => ({ a: 'a', b: 'b' }),
  });
  expect(doc.status()).toBe('unvalidated');
  expect((await doc.validate()).status).toBe('failed');
  expect(doc.fields.a.errors()[0].source).toBe('system');
  expect(doc.fields.b.errors()[0].message).toBe('sibling issue');
  expect(doc.invalid()).toBe(true);
  const wait = form({
    structure: field<number>(),
    initialValue: () => 1,
    schema: schema<number, number>(() => new Promise<never>(() => {})),
  });
  const ctrl = new AbortController();
  const cancelled = wait.validate({ abortSignal: ctrl.signal });
  ctrl.abort();
  expect((await cancelled).status).toBe('cancelled');
  expect(wait.status()).toBe('unvalidated');
  expect((await wait.validate({ timeoutMs: 5 })).status).toBe('failed');
  expect(wait.errors()[0].code).toBe('validation.timeout');
  doc.dispose();
  wait.dispose();
});

test('A-17 and A-18 Zod transforms for submission preserve editable input and skip baseline acceptance after late saves', async () => {
  const doc = form({
    structure: field<string>(),
    initialValue: () => '1.50',
    schema: z
      .string()
      .regex(/^\d+(\.\d+)?$/)
      .transform(Number),
  });
  const writes: number[] = [];
  doc.setValue('2.50', { source: 'user' });
  const sent = deferred<void>(),
    finish = deferred<void>();
  const ongoing = doc.submit(async (value) => {
    writes.push(value);
    sent.finish();
    await finish.promise;
  });
  await sent.promise;
  expect(doc.value()).toBe('2.50');
  expect(doc.submitting()).toBe(true);
  expect((await doc.submit(() => {})).status).toBe('busy');
  doc.setValue('3.75', { source: 'user' });
  finish.finish();
  expect((await ongoing).status).toBe('superseded');
  expect(doc.initialValue()).toBe('1.50');
  expect(doc.dirty()).toBe(true);
  expect((await doc.submit((value) => writes.push(value))).status).toBe('valid');
  expect(writes).toEqual([2.5, 3.75]);
  expect(doc.dirty()).toBe(false);
  expect(doc.value()).toBe('3.75');
  doc.dispose();
});

test('a changed revision during validation never dispatches the submit callback', async () => {
  const pending = deferred<StandardSchemaV1.Result<number>>();
  const doc = form({
    structure: field<string>(),
    initialValue: () => '1',
    schema: schema<string, number>(() => pending.promise),
  });
  let calls = 0;
  const submitted = doc.submit(() => calls++);
  doc.setValue('2');
  expect((await submitted).status).toBe('superseded');
  expect(calls).toBe(0);
  pending.finish({ value: 1 });
  doc.dispose();
});

test('versioned restoration preserves IDs and permitted metadata; limits and malformed snapshots fail before edits', () => {
  const options = {
    structure: array(field<string>()),
    initialValue: () => ['A', 'B'],
    maxNodes: 4,
  };
  const first = form(options);
  first.at(1).markTouched();
  first.move(1, 0, { source: 'user' });
  const doc = form({ ...options, snapshot: JSON.parse(JSON.stringify(first.snapshot())) });
  expect(doc.id).toBe(first.id);
  expect(doc.at(0).id).toBe(first.at(0).id);
  expect(doc.at(0).touched()).toBe(true);
  const original = doc.value();
  const snapshot = doc.snapshot();
  const bad = structuredClone(snapshot);
  (bad.current as { children: { tree: { id: string } }[] }).children[1].tree.id = doc.at(0).id;
  expect(() => doc.restore(bad)).toThrow('snapshot');
  expect(doc.value()).toBe(original);
  doc.append('C');
  expect(() => doc.append('D')).toThrow('limit');
  expect(doc.value()).toEqual(['B', 'A', 'C']);
  doc.reset();
  expect(doc.value()).toEqual(['A', 'B']);
  doc.restore(snapshot);
  expect(doc.value()).toEqual(['B', 'A']);
  first.dispose();
  doc.dispose();
});

test('independent validators settle their pending counts before slower siblings finish', async () => {
  const slow = deferred<StandardSchemaV1.Result<string>>();
  const doc = form({
    structure: group({
      fast: validateWith(
        field<string>(),
        schema(async () => ({ issues: [{ message: 'fast failure' }] })),
      ),
      slow: validateWith(
        field<string>(),
        schema(() => slow.promise),
      ),
    }),
    initialValue: () => ({ fast: 'x', slow: 'y' }),
  });
  const pending = doc.validate();
  await Promise.resolve();
  await Promise.resolve();
  expect(doc.fields.fast.pending()).toBe(false);
  expect(doc.fields.fast.errors()[0].message).toBe('fast failure');
  expect(doc.fields.slow.pending()).toBe(true);
  expect(doc.pending()).toBe(true);
  slow.finish({ value: 'ok' });
  expect((await pending).status).toBe('invalid');
  doc.dispose();
});

test('server issues survive unrelated edits and retained server errors clear only after successful save', async () => {
  const doc = form({
    structure: group({ a: field<number>(), b: field<number>() }),
    initialValue: () => ({ a: 1, b: 2 }),
  });
  doc.setServerErrors([{ path: ['a'], message: 'a rejected' }, { message: 'outside editor' }]);
  doc.fields.b.setValue(3);
  expect(doc.fields.a.errors()[0].message).toBe('a rejected');
  doc.fields.a.setValue(4);
  expect(doc.fields.a.errors()).toEqual([]);
  expect(doc.errors()[0].message).toBe('outside editor');
  expect((await doc.validate()).status).toBe('invalid');
  doc.setServerErrors([{ path: ['a'], message: 'save again' }], 'successful-submit');
  doc.fields.a.setValue(5);
  expect(doc.fields.a.errors()).toHaveLength(1);
  await expect(
    doc.submit(() => {
      throw Error('save failed');
    }),
  ).rejects.toThrow('save failed');
  expect(doc.fields.a.errors()).toHaveLength(1);
  expect((await doc.submit(() => {})).status).toBe('valid');
  expect(doc.fields.a.errors()).toHaveLength(0);
  doc.dispose();
});

test('deep patches preserve neighboring fields and a subtree baseline updates only that accepted branch', () => {
  const doc = form({
    structure: group({
      g: group({ a: field<number>(), b: field<number>() }),
      other: field<string>(),
    }),
    initialValue: () => ({ g: { a: 1, b: 2 }, other: 'x' }),
  });
  const seen: number[] = [];
  doc.fields.g.fields.b.value.subscribe((v) => seen.push(v));
  doc.patchValue({ g: { a: 3 } }, { source: 'user' });
  expect(doc.value()).toEqual({ g: { a: 3, b: 2 }, other: 'x' });
  doc.fields.other.setValue('y', { source: 'user' });
  doc.fields.g.commitBaseline();
  expect(doc.initialValue()).toEqual({ g: { a: 3, b: 2 }, other: 'x' });
  doc.reset();
  expect(doc.value()).toEqual({ g: { a: 3, b: 2 }, other: 'x' });
  expect(seen).toEqual([]);
  doc.dispose();
});

test('blur and debounced change trigger under an active owner and cancel when deactivated', async () => {
  let runs = 0;
  const input = {
    structure: field<string>(),
    initialValue: () => '',
    schema: schema<string, string>((value) => {
      runs++;
      return { value: String(value) };
    }),
  };
  const blur = form({ ...input, mode: 'blur' });
  blur.setValue('1');
  blur.markTouched();
  await Bun.sleep(5);
  expect(runs).toBe(0);
  blur.activate();
  blur.markTouched();
  await Bun.sleep(10);
  expect(runs).toBe(1);
  const change = form({ ...input, mode: 'change', debounceMs: 5 });
  change.activate();
  change.setValue('a');
  change.setValue('b');
  await Bun.sleep(15);
  expect(runs).toBe(2);
  change.setValue('c');
  change.deactivate();
  await Bun.sleep(10);
  expect(runs).toBe(2);
  blur.dispose();
  change.dispose();
});

test('rule dependencies invalidate active checks; replacing the schema supersedes an older transform', async () => {
  const { signal } = await import('@joinbud/signals');
  const strict = signal(false);
  const open = deferred<StandardSchemaV1.Result<string>>();
  const doc = form({
    structure: validateWith(
      field<string>(),
      schema<string, string>((v) =>
        strict() && v === '' ? { issues: [{ message: 'required' }] } : { value: String(v) },
      ),
      strict,
    ),
    initialValue: () => '',
  });
  doc.activate();
  expect((await doc.validate()).status).toBe('valid');
  strict.set(true);
  expect(doc.status()).toBe('unvalidated');
  expect((await doc.validate()).status).toBe('invalid');
  strict.set(false);
  doc.setSchema(schema<string, string>(() => open.promise));
  const old = doc.validate();
  doc.setSchema(schema<string, string>(() => ({ value: 'new rule' })));
  expect((await old).status).toBe('superseded');
  expect(await doc.validate()).toEqual({ status: 'valid', value: 'new rule' });
  open.finish({ value: 'old rule' });
  doc.deactivate();
  strict.set(true);
  expect(doc.status()).toBe('valid');
  doc.dispose();
});

test('cancelling a dispatched save releases local waiting and leaves the newer baseline untouched', async () => {
  const doc = form({ structure: field<string>(), initialValue: () => 'initial' });
  doc.setValue('edit', { source: 'user' });
  const dispatched = deferred<void>(),
    save = deferred<void>(),
    abort = new AbortController();
  const attempt = doc.submit(
    () => {
      dispatched.finish();
      return save.promise;
    },
    { abortSignal: abort.signal },
  );
  await dispatched.promise;
  abort.abort();
  expect((await attempt).status).toBe('cancelled');
  expect(doc.submitting()).toBe(false);
  expect(doc.dirty()).toBe(true);
  save.fail(Error('late failure'));
  await Promise.resolve();
  expect(doc.initialValue()).toBe('initial');
  doc.dispose();
  expect(() => doc.submitting()).toThrow('FORM_NODE_DISPOSED');
});

test('opaque and explicitly sensitive fields cannot enter a portable snapshot', () => {
  const secret = form({
    structure: group({ password: field<string>({ sensitive: true }) }),
    initialValue: () => ({ password: 'example' }),
  });
  expect(() => secret.snapshot()).toThrow('Sensitive form fields');
  secret.dispose();
  const file = form({
    structure: field<File>(),
    initialValue: () => new File(['a'], 'document.txt'),
  });
  expect(() => file.snapshot()).toThrow('plain serializable');
  file.dispose();
});

test('failed dynamic rule attachment rolls back new rows, retained edits, IDs and capacity', () => {
  let failAt = 0,
    calls = 0;
  const row = group({
    key: field<string>(),
    amount: validateWith(
      field<number>(),
      schema<number, number>((v) => ({ value: v as number })),
      () => {
        if (++calls === failAt) throw new Error('rule unavailable');
        return 1;
      },
    ),
  });
  const doc = form({
    structure: array(row),
    maxNodes: 10,
    initialValue: () => [{ key: 'a', amount: 1 }],
  });
  doc.activate();
  const original = doc.at(0);
  failAt = calls + 2;
  const input = [
    { key: 'a', amount: 9 },
    { key: 'b', amount: 2 },
    { key: 'c', amount: 3 },
  ];
  expect(() => doc.reconcile(input, { key: (v) => v.key })).toThrow('rule unavailable');
  expect(doc.value()).toEqual([{ key: 'a', amount: 1 }]);
  expect(doc.at(0)).toBe(original);
  expect(doc.dirty()).toBe(false);
  failAt = calls + 1;
  expect(() => doc.append({ key: 'b', amount: 2 })).toThrow('rule unavailable');
  expect(doc.value()).toEqual([{ key: 'a', amount: 1 }]);
  failAt = 0;
  doc.reconcile(input, { key: (v) => v.key });
  expect(doc.value()).toEqual(input);
  expect(doc.at(0)).toBe(original);
  doc.dispose();
});

test('A-19 null, empty array and empty record shapes hydrate consistently through a snapshot', () => {
  const structure = group({
    value: array(field<number>()),
    reset: record(field<number>()),
    details: nullable(group({ name: field<string>() })),
  });
  const first = form({ structure, initialValue: () => ({ value: [], reset: {}, details: null }) });
  const wire = JSON.parse(JSON.stringify(first.snapshot()));
  const second = form({
    structure,
    initialValue: () => ({ value: [9], reset: { x: 1 }, details: { name: 'n' } }),
    snapshot: wire,
  });
  expect(second.value()).toEqual({ value: [], reset: {}, details: null });
  expect(second.id).toBe(first.id);
  expect(second.fields.value.id).toBe(first.fields.value.id);
  expect(second.fields.details.branch()).toBeNull();
  expect(first.fields.details.branch()).toBeNull();
  second.fields.details.setValue({ name: 'later' });
  expect(second.fields.details.branch()?.fields.name.value()).toBe('later');
  first.dispose();
  second.dispose();
});

test('A-75: framework validation issues and errors never echo field, session or resolver values', async () => {
  // Scope: messages the form runtime writes. A validator's own issue or exception message is
  // application-authored and passed through unchanged.
  const FIELD = 'field-secret-9b2e';
  const SESSION = 'session-secret-4f1c';
  const RESOLVED = 'resolver-secret-c7d0';
  const lines: string[] = [];
  const methods = ['error', 'warn', 'log', 'info', 'debug'] as const;
  const saved = methods.map((name) => console[name]);
  for (const name of methods)
    console[name] = (...args: unknown[]) => {
      lines.push(args.map(String).join(' '));
    };
  const outputs: string[] = [];
  const doc = form({
    structure: group({
      // Empty issue list: the runtime supplies a generic message.
      email: validateWith(
        field<string>({ sensitive: true }),
        schema<string, string>(() => ({ issues: [] })),
      ),
      // No issues and no value: the runtime reports a system failure.
      session: validateWith(
        field<string>(),
        schema<string, string>(() => ({}) as never),
      ),
      // Never settles: the runtime reports a timeout.
      account: validateWith(
        field<string>(),
        schema<string, string>(() => new Promise<never>(() => {})),
      ),
    }),
    initialValue: () => ({ email: FIELD, session: SESSION, account: RESOLVED }),
  });
  try {
    const result = await doc.validate({ timeoutMs: 5 });
    expect(result.status).toBe('failed');
    const issues = result.status === 'failed' ? result.issues : [];
    expect(issues.map((i) => i.code).toSorted()).toEqual([
      'schema.issue',
      'validation.exception',
      'validation.timeout',
    ]);
    outputs.push(JSON.stringify(issues));
    for (const name of ['email', 'session', 'account'] as const)
      outputs.push(JSON.stringify(doc.fields[name].errors()));
    for (const fail of [
      () => doc.snapshot(),
      () => doc.restore({ version: 2, current: FIELD } as never),
      () => doc.patchValue({ unknown: SESSION } as never),
      () => doc.setValue({ email: FIELD, session: SESSION } as never),
    ]) {
      try {
        fail();
        outputs.push('no error');
      } catch (error) {
        outputs.push(error instanceof Error ? `${error.message}\n${error.stack}` : String(error));
      }
    }
  } finally {
    doc.dispose();
    methods.forEach((name, i) => {
      console[name] = saved[i];
    });
  }
  expect(outputs).not.toContain('no error');
  for (const text of [...outputs, ...lines])
    for (const secret of [FIELD, SESSION, RESOLVED]) expect(text).not.toContain(secret);
});

test('a blur during submit validation does not drop the save', async () => {
  const slow = {
    '~standard': {
      version: 1 as const,
      vendor: 'test',
      validate: async (value: unknown) => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        return { value };
      },
    },
  };
  const model = form({
    structure: group({ a: field<string>(), b: field<string>() }),
    initialValue: () => ({ a: 'x', b: 'y' }),
    schema: slow,
    mode: 'blur',
  });
  model.activate();
  let saved = 0;
  const pending = model.submit(async () => {
    saved++;
  });
  model.fields.b.markTouched();
  expect((await pending).status).toBe('valid');
  expect(saved).toBe(1);
  model.dispose();
});

test('restore rejects a baseline whose ids point at nodes of another shape', () => {
  const model = form({
    structure: group({ name: field<string>(), addr: group({ city: field<string>() }) }),
    initialValue: () => ({ name: 'n', addr: { city: 'c' } }),
  });
  const snapshot = JSON.parse(JSON.stringify(model.snapshot()));
  const [first, second] = snapshot.baseline.children;
  [first.tree.id, second.tree.id] = [second.tree.id, first.tree.id];
  expect(() => model.restore(snapshot)).toThrow('Snapshot baseline');
  expect(model.value.peek()).toEqual({ name: 'n', addr: { city: 'c' } });
});

test('value snapshots are frozen outside production and nested issue paths resolve', async () => {
  const model = form({
    structure: group({ lines: array(group({ qty: field<string>() })) }),
    initialValue: () => ({ lines: [{ qty: '1' }, { qty: '0' }] }),
    schema: {
      '~standard': {
        version: 1 as const,
        vendor: 'test',
        validate: () => ({ issues: [{ path: ['lines', 1, 'qty'], message: 'bad' }] }),
      },
    },
  });
  const value = model.value.peek();
  expect(Object.isFrozen(value.lines)).toBe(true);
  expect(() => (value.lines as { qty: string }[]).push({ qty: '2' })).toThrow();
  expect((await model.validate()).status).toBe('invalid');
  expect(model.fields.lines.at(1).fields.qty.errors.peek()[0]?.message).toBe('bad');
  expect(model.fields.lines.at(0).fields.qty.errors.peek()).toEqual([]);
  model.dispose();
});

test('field presentation survives validation and snapshot hydration without loading choices', async () => {
  let requests = 0;
  const country = validateWith(
    field<string, { region: string }>({
      ui: {
        kind: 'select',
        label: 'Country',
        options: {
          load: () => {
            requests++;
            return [];
          },
        },
      },
    }),
    z.string().min(1),
  );
  const initialValue = () => ({ first: 'IN', second: '' });
  const structure = group({ first: subform(country), second: subform(country) });
  const model = form({ structure, initialValue });
  model.activate();
  expect((await model.validate()).status).toBe('invalid');
  expect(model.fields.first.id).not.toBe(model.fields.second.id);
  expect(model.fields.first.ui).toBe(model.fields.second.ui);
  expect(model.fields.first.ui).toBe(country.ui);
  const wire = JSON.stringify(model.snapshot());
  expect(wire).not.toContain('Country');
  const restored = form({ structure, initialValue, snapshot: JSON.parse(wire) });
  expect(restored.fields.first.id).toBe(model.fields.first.id);
  expect(restored.fields.first.ui).toBe(country.ui);
  expect(requests).toBe(0);
  model.dispose();
  restored.dispose();

  const options: ChoiceEntry[] = [
    { id: 'regions', label: 'Regions', children: [{ value: 'APAC', label: 'Asia Pacific' }] },
  ];
  const choice = field<string>({ ui: { kind: 'select', options } });
  expect(Object.isFrozen(options)).toBe(false);
  options.length = 0;
  if (
    choice.ui?.kind !== 'select' ||
    typeof choice.ui.options === 'function' ||
    'load' in choice.ui.options
  )
    throw new Error('Expected static choices');
  expect(choice.ui.options).toHaveLength(1);
  expect(Object.isFrozen(choice.ui.options[0].children)).toBe(true);
});

test('positional array aliases reuse existing bounds, identity and disposal', () => {
  const items = form({ structure: array(field<string>()), initialValue: () => [] });
  items.removeFirst({ source: 'user' });
  items.removeLast({ source: 'user' });
  expect(items.dirty()).toBe(false);
  const b = items.add('B');
  const a = items.addFirst('A');
  const c = items.addAt(2, 'C');
  items.reorder(0, 0, { source: 'user' });
  expect(items.dirty()).toBe(false);
  items.reorder(0, 2, { source: 'user' });
  expect(items.controls()).toEqual([b, c, a]);
  expect(items.dirty()).toBe(true);
  expect(() => items.addAt(4, 'D')).toThrow('Invalid insertion position');
  expect(() => items.reorder(3, 3)).toThrow('Invalid form array position');
  items.removeFirst();
  items.removeLast();
  expect(b.isDisposed()).toBe(true);
  expect(a.isDisposed()).toBe(true);
  expect(items.controls()).toEqual([c]);
  items.dispose();
  expect(() => items.removeFirst()).toThrow('FORM_NODE_DISPOSED');
  expect(() => items.removeLast()).toThrow('FORM_NODE_DISPOSED');
  expect(() => items.add('D')).toThrow('FORM_NODE_DISPOSED');
  expect(() => items.reorder(0, 0)).toThrow('FORM_NODE_DISPOSED');
});

test('transient editor issues block model submission until correction or a same-value reset', async () => {
  const model = form({ structure: array(field<number | null>()), initialValue: () => [1, 2] });
  const edited = model.at(0);
  let resets = 0;
  const draft = (edited as unknown as { [REGISTER_DRAFT](onReset: () => void): FieldDraft })[
    REGISTER_DRAFT
  ](() => {
    resets++;
  });
  let saves = 0;
  const save = () => {
    saves++;
  };
  draft.setIssue('Enter a valid amount');
  expect(edited.value()).toBe(1);
  expect(edited.invalid()).toBe(true);
  expect(edited.dirty()).toBe(false);
  model.reorder(0, 1);
  const invalid = await model.submit(save);
  expect(invalid).toMatchObject({
    status: 'invalid',
    issues: [{ message: 'Enter a valid amount', path: [1], nodeId: edited.id }],
  });
  expect(saves).toBe(0);
  edited.setDisabled(true);
  expect((await model.submit(save)).status).toBe('valid');
  edited.setDisabled(false);
  edited.reset();
  await Promise.resolve();
  expect(resets).toBe(1);
  expect(edited.value()).toBe(1);
  expect(edited.errors()).toEqual([]);
  draft.setIssue('Invalid again');
  const snapshot = model.snapshot();
  model.restore(snapshot);
  await Promise.resolve();
  expect(resets).toBe(2);
  draft.setIssue('Invalid again');
  draft.dispose();
  expect((await model.submit(save)).status).toBe('valid');
  expect(saves).toBe(2);
  model.dispose();
  draft.setIssue('Ignored after disposal');
});

test('an input issue supersedes a submission validating the unchanged model value', async () => {
  const validator = deferred<{ value: string }>();
  const model = form({
    structure: field<string>(),
    initialValue: () => 'accepted',
    schema: schema<string, string>(() => validator.promise),
  });
  const draft = (model as unknown as { [REGISTER_DRAFT](onReset: () => void): FieldDraft })[
    REGISTER_DRAFT
  ](() => {});
  let saves = 0;
  const attempt = model.submit(() => {
    saves++;
  });
  draft.setIssue('Unfinished text');
  validator.finish({ value: 'accepted' });
  expect(await attempt).toEqual({ status: 'superseded' });
  expect(saves).toBe(0);
  expect(model.value()).toBe('accepted');
  expect(model.errors()[0]?.message).toBe('Unfinished text');
  model.dispose();
});
