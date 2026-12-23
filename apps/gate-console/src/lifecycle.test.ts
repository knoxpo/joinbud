import { expect, test } from 'bun:test';
import type { FeatureDefinition } from '@joinbud/gate';
import { readCsv, toCsv } from './csv.ts';
import { DAY, type Life, lifeStage } from './lifecycle.ts';

const definition: FeatureDefinition = { kind: 'boolean', default: false, safeDefault: false };
const now = 100 * DAY;
const stage = (life: Partial<Life>) =>
  lifeStage({ definition, published: true, changedMs: now, reasons: [], ...life }, now, 30);

test('a feature moves from new to removable', () => {
  expect(stage({ published: false })).toBe('fresh');
  expect(stage({})).toBe('live');
  expect(stage({ changedMs: now - 30 * DAY })).toBe('live');
  const changedMs = now - 31 * DAY;
  expect(stage({ changedMs })).toBe('stale');
  expect(stage({ changedMs, uses: 3 })).toBe('used');
  expect(stage({ changedMs, uses: 0 })).toBe('removable');
  // Nothing is known about a feature from before the logs.
  expect(stage({ changedMs: undefined })).toBe('stale');
  expect(stage({ reasons: ['review-due'] })).toBe('stale');
  expect(stage({ reasons: ['same-for-everyone'] })).toBe('live');
  expect(stage({ changedMs, uses: 0, definition: { ...definition, tags: ['permanent'] } })).toBe(
    'permanent',
  );
});

test('a table cannot smuggle in formulas or cells', () => {
  expect(toCsv([['a', 'b,c', 'd"e', 'f\ng', 1, undefined]])).toBe(
    '"a","b,c","d""e","f\ng",1,""\r\n',
  );
  for (const text of ['=1+1', '+1', '-1', '@x', '\tx', ' =1'])
    expect(toCsv([[text]])).toStartWith(`"'`);
  // Every delimiter a spreadsheet may split at.
  for (const at of [';', ',', '\t', '\n', '; ', ';"'])
    expect(toCsv([['a', `b${at}=1+1`]])).toMatch(/[;,\t\n]'["\s]*=1\+1/);
  expect(toCsv([[-1]])).toBe('-1\r\n');
});

test('a table is read with the separator it has', () => {
  expect(readCsv('\uFEFFid;name\r\n"u;1";"Say ""hi""\nthere"\r\n\r\nu2;\r\n')).toEqual([
    ['id', 'name'],
    ['u;1', 'Say "hi"\nthere'],
    ['u2', ''],
  ]);
  expect(readCsv('u1\nu2')).toEqual([['u1'], ['u2']]);
  expect(readCsv('')).toEqual([]);
  expect(readCsv(toCsv([['a', 'b, c']]))).toEqual([['a', 'b, c']]);
});
