import { expect, test } from 'bun:test';
import { placeOf } from './sortable.tsx';

test('a dragged entry passes those whose middle it covers', () => {
  // A tall entry between two small ones, 10 apart.
  const boxes = [
    { top: 0, height: 50 },
    { top: 60, height: 200 },
    { top: 270, height: 50 },
  ];
  expect(placeOf(boxes, 0, 0)).toBe(0);
  expect(placeOf(boxes, 0, 109)).toBe(0);
  expect(placeOf(boxes, 0, 111)).toBe(1);
  expect(placeOf(boxes, 0, 1000)).toBe(2);
  expect(placeOf(boxes, 1, 36)).toBe(2);
  expect(placeOf(boxes, 1, -36)).toBe(0);
  expect(placeOf(boxes, 2, -1000)).toBe(0);
});
