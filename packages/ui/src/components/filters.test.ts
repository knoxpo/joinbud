import { expect, test } from 'bun:test';
import { sayFilter } from './filters.tsx';
import { sayDay } from './timeline.tsx';

const field = { key: 'who', label: 'Who', icon: null };

test('a filter says how it compares', () => {
  const people = { ...field, options: ['ann', ['key:1', 'CI']] as const };
  expect(sayFilter(people, ['key:1'])).toEqual(['is', 'CI']);
  expect(sayFilter(people, ['gone'])).toEqual(['is', 'gone']);
  expect(sayFilter(people, ['ann', 'key:1'])).toEqual(['is one of', '2 selected']);
  expect(sayFilter(field, ['2026-12-23T14:30', ''])[0]).toBe('after');
  expect(sayFilter(field, ['', '2026-12-23T14:30'])[0]).toBe('before');
  expect(sayFilter(field, ['2026-12-01T00:00', '2026-12-23T14:30'])[1]).toContain(' to ');
});

test('days near today have a name', () => {
  const now = new Date(2026, 11, 23, 0, 5).getTime();
  expect(sayDay(now + 60_000, now)).toBe('Today');
  expect(sayDay(now - 600_000, now)).toBe('Yesterday');
  expect(sayDay(now + 86_400_000, now)).toBe('Tomorrow');
  expect(sayDay(now - 5 * 86_400_000, now)).toContain('2026');
});
