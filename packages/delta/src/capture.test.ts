import { expect, test } from 'bun:test';
import { batch, captureReads, computed, signal } from './index.js';

test('a capture records reads without subscribing until asked', () => {
  const count = signal(1);
  const double = computed(() => count() * 2);
  const capture = captureReads(() => double() + 1);
  expect(capture.value).toBe(3);
  expect(capture.isCurrent()).toBe(true);
  count.set(2);
  expect(capture.isCurrent()).toBe(false);
});

test('a subscriber hears changes until released, and a release detaches', () => {
  const count = signal(1);
  const capture = captureReads(() => count());
  let heard = 0;
  const release = capture.subscribe(() => heard++);
  batch(() => {
    count.set(2);
    count.set(3);
  });
  expect(heard).toBe(1);
  release();
  release();
  count.set(4);
  expect(heard).toBe(1);
  expect(capture.isCurrent()).toBe(false);
});

test('an unchanged computed keeps the capture current', () => {
  const count = signal(1);
  const parity = computed(() => count() % 2);
  const capture = captureReads(() => parity());
  count.set(3);
  expect(capture.isCurrent()).toBe(true);
});

test('writing a signal inside a capture throws', () => {
  const count = signal(1);
  expect(() => captureReads(() => count.set(2))).toThrow('cannot write');
});
