import { expect, test } from 'bun:test';
import { changedRepeats, inEffect, sayRepeat } from './repeats.ts';
import type { Published } from './scope.tsx';

test('repeating times are said in words', () => {
  const say = (days: number[], from: string, to: string) =>
    sayRepeat({ zone: 'UTC', times: [{ days, from, to }] })[0];
  expect(say([5], '18:00', '22:00')).toBe('Every Friday, 18:00 to 22:00 (UTC)');
  expect(say([5, 1], '22:00', '02:00')).toBe(
    'Every Monday and Friday, 22:00 to 02:00 on the next day (UTC)',
  );
  expect(say([1, 2, 3, 4, 5], '09:00', '00:00')).toBe(
    'Every Monday to Friday, 09:00 to 00:00 (UTC)',
  );
  expect(say([1, 3, 5], '00:00', '00:00')).toBe(
    'Every Monday, Wednesday and Friday, all day (UTC)',
  );
  expect(say([1, 2, 3, 4, 5, 6, 7], '08:00', '09:00')).toBe('Every day, 08:00 to 09:00 (UTC)');
});

test('added, changed and removed times are found', () => {
  const one = { zone: 'UTC', times: [{ days: [1], from: '08:00', to: '09:00' }] };
  const other = { ...one, zone: 'Europe/Berlin' };
  expect(changedRepeats({ a: one, b: one, c: one }, { a: one, b: other, d: one })).toEqual([
    'b',
    'c',
    'd',
  ]);
  expect(changedRepeats(undefined, undefined)).toEqual([]);
});

test('what is on now follows the window of the server', () => {
  const window = { startMs: 5, endMs: 9 };
  const published = {
    content: { a: { assign: true }, b: { assign: true } },
    repeats: { a: {} },
    config: { features: { a: { assign: true, window }, b: { assign: true } } },
  } as unknown as Published;
  expect(inEffect(published)).toEqual({ a: { assign: true, window }, b: { assign: true } });
  expect(inEffect(undefined)).toEqual({});
});
