// Compile-time contract. `bun run typecheck` fails when an expected error disappears.
import { expect, test } from 'bun:test';
import { createFeatures, defineFeatures } from './index.js';

const definitions = defineFeatures({
  'app.home': {
    kind: 'variant',
    variants: ['classic', 'modern'],
    default: 'classic',
    safeDefault: 'classic',
  },
  'app.export': { kind: 'boolean', default: false, safeDefault: false },
  'app.pageSize': { kind: 'number', default: 25, safeDefault: 25, schema: { min: 1, max: 100 } },
  'app.limits': {
    kind: 'json',
    schema: {
      type: 'object',
      properties: {
        max: { type: 'number' },
        mode: { type: 'string', enum: ['soft', 'hard'] },
        tags: { type: 'array', items: { type: 'string' } },
      },
      optional: ['tags'],
    },
    default: { max: 1, mode: 'soft' },
    safeDefault: { max: 0, mode: 'hard' },
  },
});
const scope = createFeatures({ definitions }).scope({ environment: 'test', nowMs: 0 });

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const is = <_T extends true>() => {};

test('A-03: keys, kinds and values are typed', () => {
  const home = scope.variant('app.home');
  is<Equal<typeof home, 'classic' | 'modern'>>();
  const size = scope.value('app.pageSize');
  is<Equal<typeof size, number>>();
  const limits = scope.value('app.limits');
  const mode: 'soft' | 'hard' = limits.mode;
  const tags: readonly string[] | undefined = limits.tags;
  const both = scope.evaluateMany(['app.home', 'app.export']);
  is<Equal<(typeof both)['app.export']['value'], boolean>>();
  expect([home, size, mode, tags]).toEqual(['classic', 25, 'soft', undefined]);
});

test('A-03: misuse does not compile, and fails at run time too', () => {
  // @ts-expect-error unknown key
  expect(() => scope.evaluate('app.hom')).toThrow('not defined');
  // @ts-expect-error a variant feature is not Boolean
  expect(() => scope.isEnabled('app.home')).toThrow('not boolean');
  // @ts-expect-error a Boolean feature has no variant
  expect(() => scope.variant('app.export')).toThrow('not variant');
  // @ts-expect-error unknown key in a batch
  expect(() => scope.evaluateMany(['app.home', 'nope'])).toThrow('not defined');
  expect(() =>
    defineFeatures({
      a: {
        kind: 'variant',
        variants: ['x', 'y'],
        // @ts-expect-error default is not a declared variant
        default: 'z',
        safeDefault: 'x',
      },
    }),
  ).toThrow('features.a.default (invalid-value)');
  expect(() =>
    // @ts-expect-error an unavailable Boolean feature must be false
    defineFeatures({ a: { kind: 'boolean', default: true, safeDefault: true } }),
  ).toThrow('features.a.safeDefault (unsafe-default)');
  // @ts-expect-error static value of the wrong type
  expect(() => createFeatures({ definitions, static: { 'app.export': 'yes' } })).toThrow('Invalid');
});
