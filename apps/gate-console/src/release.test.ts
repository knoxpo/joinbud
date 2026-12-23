import { expect, test } from 'bun:test';
import { overAt, sayGate, sayTo, sayWhy, stateOf } from './release.ts';

test('steps are said in words', () => {
  expect(sayTo({ to: 'everyone' })).toBe('everyone');
  expect(sayTo({ to: { shareBps: 1_250 } })).toBe('12.5% of people');
  expect(sayTo({ to: { segment: 'beta' } })).toBe('the segment beta');
  expect(sayGate({ hours: 0, person: false })).toBe('');
  expect(sayGate({ hours: 24, person: true })).toBe('wait 24 hours, then somebody continues');
});

test('a release says where it is and why it stopped', () => {
  const steps = [{ environment: 'a', to: 'everyone', hours: 2, person: false }] as const;
  expect(overAt({ steps, step: 0, sinceMs: 1_000 })).toBe(7_201_000);
  expect([0, 1, 2].map((place) => stateOf({ status: 'running', step: 1 }, place))).toEqual([
    'done',
    'now',
    'later',
  ]);
  expect(stateOf({ status: 'stopped', step: 1 }, 1)).toBe('stopped');
  expect(stateOf({ status: 'done', step: 1 }, 1)).toBe('done');
  expect(sayWhy({ why: 'person', reason: 'Later' })).toBe(
    'Stopped, because somebody stopped it: Later',
  );
  expect(sayWhy({ why: 'odd' })).toContain('(odd)');
});
