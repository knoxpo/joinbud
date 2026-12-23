import { expect, test } from 'bun:test';
import { checkStaticOutput, staticConflicts, staticDefines, staticFeatures } from './build';
import { defineFeatures, FeaturesError } from './index';

const manifest = defineFeatures({
  'app.home': {
    kind: 'variant',
    variants: ['classic', 'modern'],
    default: 'classic',
    safeDefault: 'classic',
    authority: { server: 'enforce', tenant: 'assign' },
  },
  'app.export': { kind: 'boolean', default: false, safeDefault: false },
  'app.export.csv': { kind: 'boolean', default: false, safeDefault: false },
  'app.search': { kind: 'boolean', default: false, safeDefault: false },
  'app.limit': { kind: 'number', default: 1, safeDefault: 1 },
  'app.title': { kind: 'string', default: '', safeDefault: '' },
  'app.theme': {
    kind: 'json',
    schema: { type: 'boolean' },
    default: false,
    safeDefault: false,
  },
});

function codeOf(run: () => unknown) {
  try {
    run();
  } catch (error) {
    if (error instanceof FeaturesError) return error.code;
    throw error;
  }
  return undefined;
}

test('values become source text under dotted names', () => {
  expect(
    staticDefines(manifest, {
      'app.home': 'classic',
      'app.search': true,
      'app.export.csv': undefined,
    }),
  ).toEqual({ '__FEATURE__.app.home': '"classic"', '__FEATURE__.app.search': 'true' });
});

test('unknown keys, wrong values and unsuitable kinds are refused', () => {
  // @ts-expect-error unknown key
  expect(codeOf(() => staticDefines(manifest, { 'app.gone': true }))).toBe('unknown-feature');
  // @ts-expect-error unknown variant
  expect(codeOf(() => staticDefines(manifest, { 'app.home': 'gone' }))).toBe('invalid-options');
  // @ts-expect-error text instead of a Boolean
  expect(codeOf(() => staticDefines(manifest, { 'app.search': 'true' }))).toBe('invalid-options');
  // @ts-expect-error numbers select no implementation
  expect(codeOf(() => staticDefines(manifest, { 'app.limit': 1 }))).toBe('wrong-kind');
  // @ts-expect-error text selects no implementation
  expect(codeOf(() => staticDefines(manifest, { 'app.title': '' }))).toBe('wrong-kind');
  // @ts-expect-error structured values select no implementation
  expect(codeOf(() => staticDefines(manifest, { 'app.theme': false }))).toBe('wrong-kind');
  for (const values of [null, [], 'app.home', { 'app.home': null }])
    expect(codeOf(() => staticDefines(manifest, values as never))).toBe('invalid-options');
  expect(codeOf(() => staticFeatures(manifest, { 'app.home': 'gone' as never }))).toBe(
    'invalid-options',
  );
});

test('a key that another key continues is refused, even if only one of them is static', () => {
  expect(() => staticDefines(manifest, { 'app.export': true })).toThrow('app.export.csv');
  expect(staticDefines(manifest, { 'app.export.csv': true })).toEqual({
    '__FEATURE__.app.export.csv': 'true',
  });
});

test('the output check names the file and the expression', () => {
  expect(() => checkStaticOutput('a.js', 'x(__FEATURE__.app.typo)')).toThrow(
    '"__FEATURE__.app.typo" is left in a.js',
  );
  for (const code of ['__FEATURE__[key]', 'const{app}=__FEATURE__', '__FEATURE__?.app?.home'])
    expect(codeOf(() => checkStaticOutput('a.js', code))).toBe('unknown-feature');
  expect(() => checkStaticOutput('a.js', 'MY__FEATURE__ + "classic"')).not.toThrow();
});

test('the plugin checks scripts emitted as text or bytes, and no other asset', () => {
  const { handler } = staticFeatures(manifest, {}).generateBundle;
  const text = 'é; __FEATURE__.app.typo';
  for (const source of [text, new TextEncoder().encode(text)])
    expect(() => handler({}, { 'worker.js': { type: 'asset', source } })).toThrow('worker.js');
  handler({}, { 'a.js.map': { type: 'asset', source: text } });
});

const envelope = {
  schemaVersion: 1,
  revision: 1,
  project: 'shop',
  environment: 'production',
  manifestId: 'default',
} as const;

test('every assignment of an excluded value is a conflict', () => {
  const rollout = { key: 'home', identity: 'subjectId' } as const;
  const config = {
    ...envelope,
    features: {
      'app.home': {
        enforce: 'modern',
        assign: 'modern',
        ruleAssignments: [
          { id: 'a', value: 'modern' },
          { id: 'b', value: 'classic' },
          { id: 'c', rollout: { ...rollout, percentageBps: 0, value: 'modern' } },
          {
            id: 'd',
            rollout: {
              ...rollout,
              allocations: [
                { value: 'classic', weightBps: 5000 },
                { value: 'modern', weightBps: 5000 },
              ],
            },
          },
        ],
      },
      'app.search': { assign: true },
    },
  };
  const found = staticConflicts(manifest, { 'app.home': 'classic' }, config);
  expect(found.map(({ path }) => path)).toEqual([
    'features.app.home.enforce',
    'features.app.home.assign',
    'features.app.home.ruleAssignments.0.value',
    'features.app.home.ruleAssignments.2.rollout.value',
    'features.app.home.ruleAssignments.3.rollout.allocations.1.value',
  ]);
  expect(found[0]).toEqual({
    feature: 'app.home',
    path: 'features.app.home.enforce',
    value: 'modern',
    fixed: 'classic',
  });
  expect(staticConflicts(manifest, { 'app.search': false }, config)).toHaveLength(1);
});

test('a tenant assignment is a conflict; denials and kill switches are not', () => {
  const fixed = { 'app.home': 'modern' } as const;
  const tenant = { ...envelope, tenantId: 't' };
  expect(
    staticConflicts(manifest, fixed, {
      ...tenant,
      features: { 'app.home': { assign: 'classic' } },
    }),
  ).toEqual([
    { feature: 'app.home', path: 'features.app.home.assign', value: 'classic', fixed: 'modern' },
  ]);
  expect(
    staticConflicts(manifest, fixed, { ...tenant, features: { 'app.home': { deny: true } } }),
  ).toEqual([]);
  expect(
    staticConflicts(manifest, fixed, {
      ...envelope,
      features: { 'app.home': { killSwitch: true, window: { endMs: 1 } } },
    }),
  ).toEqual([]);
});

test('invalid configuration is refused instead of searched', () => {
  expect(
    codeOf(() => staticConflicts(manifest, {}, { ...envelope, features: { 'app.gone': {} } })),
  ).toBe('invalid-config');
});
