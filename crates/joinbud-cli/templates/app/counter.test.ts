import { expect, test } from 'bun:test';
import { count, increment } from '../src/counter';

test('the counter publishes an increment', () => {
  const previous = count();
  increment();
  expect(count()).toBe(previous + 1);
});
