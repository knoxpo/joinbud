import { expect, test } from 'bun:test';
import {
  bigintSlot,
  createHydrationRegistry,
  createTransferWriter,
  type TransferSchema,
  type TransferSlot,
} from './index';

const text: TransferSlot<string> = {
  id: 'note',
  version: 1,
  encode: (value) => value,
  decode(value) {
    if (typeof value !== 'string') throw new Error('string required');
    return value;
  },
};
const amount = bigintSlot('amount');
const schema: TransferSchema = { root: 'shop', slots: [text, amount] };
function payload(generation: string) {
  const writer = createTransferWriter(schema, generation);
  writer.capture('cart:a', text, '</script><img>&\u2028\u2029');
  writer.capture('cart:b', text, 'second');
  writer.capture('cart:a', amount, 9007199254740995n);
  return writer.seal(['fast', 'slow']);
}
test('scoped canonical bigint and sink-safe initial data survive until delayed completion', () => {
  const body = payload('nav');
  expect(body).not.toMatch(/[<>&\u2028\u2029]/);
  const registry = createHydrationRegistry(schema),
    version = registry.open('nav', body);
  version.complete('fast');
  expect(version.pending).toBe(1);
  expect(version.read('cart:a', text)).toBe('</script><img>&\u2028\u2029');
  expect(version.read('cart:b', text)).toBe('second');
  expect(version.read('cart:a', amount)).toBe(9007199254740995n);
  version.complete('slow');
  version.complete('slow');
  expect(version.pending).toBe(0);
  expect(() => version.read('cart:a', text)).toThrow();
  registry.dispose();
});
test('failed replacement cannot retire the current generation; repeated navigations abandon prior entries', () => {
  const registry = createHydrationRegistry(schema);
  let previous = registry.open('0', payload('0'));
  for (let i = 1; i <= 1000; i++) {
    const gen = String(i);
    expect(() => registry.open(gen, '')).toThrow();
    expect(previous.read('cart:b', text)).toBe('second');
    const next = registry.open(gen, payload(gen));
    expect(previous.pending).toBe(0);
    expect(() => previous.read('cart:b', text)).toThrow();
    previous = next;
  }
  registry.dispose();
  expect(previous.pending).toBe(0);
  expect(() => registry.open('another', payload('another'))).toThrow();
});
test('reject wrong root, schema, missing field, duplicates, unsupported encoded objects and excessive depth or size', () => {
  const writer = createTransferWriter(schema, '1');
  writer.capture('cart', text, 'one');
  expect(() => writer.capture('cart', text, 'two')).toThrow();
  expect(() => writer.capture('cart', { ...text }, 'unknown')).toThrow();
  expect(() => writer.seal(['a', 'a'])).toThrow();
  const good = writer.seal(['a']);
  expect(() => writer.capture('cart:new', text, 'bad')).toThrow();
  const registry = createHydrationRegistry(schema);
  expect(() => registry.open('2', good)).toThrow();
  for (const change of [
    (x: unknown[]) => {
      x[1] = 'other';
    },
    (x: unknown[]) => {
      x[0] = 2;
    },
    (x: unknown[]) => {
      x[4] = [['cart', 'unknown', 1, 0]];
    },
    (x: unknown[]) => {
      x[4] = [['a', 'amount', 1, ['bigint', '01']]];
    },
    (x: unknown[]) => {
      x[4] = [
        ['a', 'note', 1, 'a'],
        ['a', 'note', 1, 'b'],
      ];
    },
  ]) {
    const data = JSON.parse(good);
    change(data);
    expect(() => registry.open('1', JSON.stringify(data))).toThrow();
  }
  const current = registry.open('1', good);
  expect(() => current.read('missing', text)).toThrow();
  expect(() => registry.open('1', good)).toThrow();
  const opaque: TransferSlot<unknown> = {
    id: 'raw',
    version: 1,
    encode: (value) => value,
    decode: (value) => value,
  };
  const small = createTransferWriter(
    { root: 'id', slots: [opaque], maxBytes: 64, maxDepth: 1 },
    'req',
  );
  expect(() => small.capture('s', opaque, new Date())).toThrow();
  expect(() => small.capture('s', opaque, [[1]])).toThrow();
  expect(() => small.capture('s', opaque, 42n)).toThrow();
  expect(() => small.capture('s', opaque, '💜'.repeat(70))).toThrow();
});
test('encoded records are copied at capture and decoded snapshots remain frozen with stable identity', () => {
  const record: TransferSlot<{ name: string }> = {
    id: 'record',
    version: 1,
    encode: (v) => v,
    decode(input) {
      const value = input as { name: string };
      if (typeof value.name !== 'string') throw new Error('Invalid record');
      return value;
    },
  };
  const settings = { root: 'docs', slots: [record] },
    writer = createTransferWriter(settings, 'req');
  const live = { name: 'before' };
  writer.capture('a', record, live);
  live.name = 'after';
  const version = createHydrationRegistry(settings).open('req', writer.seal(['first']));
  const read = version.read('a', record);
  expect(read.name).toBe('before');
  expect(Object.isFrozen(read)).toBe(true);
  expect(version.read('a', record)).toBe(read);
});
