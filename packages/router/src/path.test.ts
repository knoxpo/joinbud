import { expect, test } from 'bun:test';
import { __jbDecorate } from '@joinbud/decorators';
import { path, pathOf } from './index.ts';

test('@path records a pattern that pathOf reads back', () => {
  const show = __jbDecorate((id: string) => id, [path('/users/:id')], {
    kind: 'function',
    name: 'show',
    module: 'src/users.ts',
  });
  expect(pathOf(show)).toBe('/users/:id');
  expect(show('7')).toBe('7');
  expect(pathOf(() => 1)).toBeUndefined();
  expect(() => path('users')).toThrow('must start with "/"');
});
