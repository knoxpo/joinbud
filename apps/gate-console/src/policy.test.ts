import { expect, test } from 'bun:test';
import type { FeatureDefinition, FeaturePolicy } from '@joinbud/gate';
import {
  attributesIn,
  conditionForm,
  describe,
  hasList,
  neverIs,
  policyForm,
  readCondition,
  readPolicy,
  segmentsIn,
} from './policy.ts';

const attributes = { plan: 'string', seats: 'number' } as const;
const theme: FeatureDefinition = {
  kind: 'variant',
  variants: ['old', 'new'],
  default: 'old',
  safeDefault: 'old',
};
const pro = { attribute: 'plan', op: 'eq', value: 'pro' } as const;
const rollout = { key: 'k', identity: 'subjectId', value: 'new', percentageBps: 1234 } as const;

test('a form gives back the policy it was made from', () => {
  const policies: FeaturePolicy[] = [
    {},
    { assign: 'new' },
    { enforce: 'old', lifecycle: 'beta' },
    { window: { startMs: 1_000 }, eligibility: pro, entitlement: { not: pro } },
    { eligibility: { any: [pro, { attribute: 'seats', op: 'in', value: [1, 2.5] }] } },
    { eligibility: { all: [{ any: [pro, pro] }, pro] } },
    { eligibility: { attribute: 'plan', op: 'in', value: ['a, b'] } },
    {
      ruleAssignments: [
        { id: 'a', if: { attribute: 'seats', op: 'exists' }, value: 'new' },
        { id: 'b', rollout: { ...rollout, salt: 's', holdout: { key: 'h', percentageBps: 50 } } },
        {
          id: 'c',
          window: { startMs: 1_000, endMs: 2_000 },
          rollout: {
            key: 'k',
            identity: 'tenantId',
            allocations: [
              { value: 'new', weightBps: 1 },
              { value: 'old', weightBps: 9_999 },
            ],
          },
        },
      ],
    },
  ];
  for (const policy of policies) {
    const form = policyForm('theme', policy, theme, attributes);
    if (!form) throw new Error(JSON.stringify(policy));
    expect(readPolicy('theme', form, theme, attributes)).toEqual(policy);
    // Only a nested condition is shown as JSON.
    expect(form.eligibility.mode === 'json').toBe(
      Boolean(policy.eligibility && 'all' in policy.eligibility),
    );
  }
});

test('a policy the form cannot show is left to the JSON editor', () => {
  for (const policy of [
    { assign: 'new', enforce: 'old' },
    { window: { startMs: 1 } },
    { ruleAssignments: [], assign: 'new' },
  ] as FeaturePolicy[])
    expect(policyForm('theme', policy, theme, attributes)).toBeUndefined();
});

test('wrong input names the field', () => {
  const form = policyForm('theme', { ruleAssignments: [{ id: 'a', rollout }] }, theme, attributes);
  const [rule] = form?.rules ?? [];
  if (!form || !rule) throw new Error('no form');
  const path = (change: object) => {
    try {
      readPolicy('theme', { ...form, rules: [{ ...rule, ...change }] }, theme, attributes);
    } catch (error) {
      return (error as { path?: unknown }).path;
    }
    return undefined;
  };
  expect(path({})).toBeUndefined();
  expect(path({ percent: '101' })).toEqual(['rules', 0, 'percent']);
  expect(path({ percent: '' })).toEqual(['rules', 0, 'percent']);
  expect(path({ value: 'blue' })).toEqual(['rules', 0, 'value']);
  expect(path({ id: ' ' })).toEqual(['rules', 0, 'id']);
});

test('policies read as sentences', () => {
  expect(describe({ ruleAssignments: [{ id: 'half', if: { not: pro }, rollout }] })).toEqual([
    '1. Rule “half”: if not (plan is “pro”): 12.34% of users: “new” (assignment “k”)',
  ]);
  const split = {
    key: 'k',
    identity: 'tenantId' as const,
    allocations: [{ value: 1, weightBps: 10_000 }],
  };
  expect(describe({ ruleAssignments: [{ id: 'all', rollout: split }] })).toEqual([
    '1. Rule “all”: 100% of tenants: 1 (assignment “k”)',
  ]);
});

test('a feature that nobody has is found', () => {
  const chat = { kind: 'boolean', default: false, safeDefault: false } as const;
  const never = (policy: object, kill?: object, definition: FeatureDefinition = chat) =>
    neverIs(definition, policy, kill, true, 1_000);
  expect(never({})).toBe(true);
  expect(never({ assign: true })).toBe(false);
  expect(never({ assign: true }, {})).toBe(true);
  expect(never({ assign: true }, { untilMs: 500 })).toBe(false);
  expect(never({ enforce: false, assign: true })).toBe(true);
  expect(never({ ruleAssignments: [{ id: 'a', value: true }] })).toBe(false);
  expect(never({}, undefined, { ...chat, authority: { user: 'eligible-preference' } })).toBe(false);
});

test('attributes of nested conditions are found', () => {
  const policy = { eligibility: { any: [{ not: pro }, { all: [pro] }] }, assign: 'new' };
  expect(attributesIn(policy)).toEqual(['plan']);
});

test('a condition can use segments', () => {
  const both = { all: [{ segment: 'beta' }, { not: { segment: 'staff' } }, pro] };
  expect(readCondition(conditionForm(both, attributes), attributes, [])).toEqual(both);
  const policy = {
    eligibility: both,
    // A value that looks like a condition is none.
    ruleAssignments: [{ id: 'r', if: { segment: 'beta' }, value: { segment: 'no' } }],
  };
  expect(segmentsIn(policy)).toEqual(['beta', 'staff']);
  const segments = {
    list: { identity: 'subjectId' },
    a: { if: { segment: 'list' } },
    b: { if: pro },
  };
  expect(['list', 'a', 'b'].map((name) => hasList(segments as never, name))).toEqual([
    true,
    true,
    false,
  ]);
  const form = conditionForm({ segment: 'beta' }, attributes);
  const [item] = form.items;
  const empty = { ...form, items: item ? [{ ...item, value: '' }] : [] };
  expect(() => readCondition(empty, attributes, [])).toThrow('Choose a segment.');
});
