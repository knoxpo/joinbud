import { describe, expect, test } from 'bun:test';
import { diffPolicies, diffSegments, simulate, staleFeatures } from './analysis.ts';
import type { FeatureConfig, FeaturePolicy, Rollout } from './config.ts';
import { defineFeatures } from './definitions.ts';

const values = ['base', 'a', 'b', 'c'];
const definitions = defineFeatures({
  theme: {
    kind: 'variant',
    variants: values,
    default: 'base',
    safeDefault: 'base',
    authority: { tenant: 'restrict' },
    owner: 'design',
    reviewAtMs: 100,
  },
  chat: { kind: 'boolean', default: false, safeDefault: false },
  beta: { kind: 'boolean', default: false, safeDefault: false },
});
const config = (features: Record<string, FeaturePolicy>) =>
  ({
    schemaVersion: 1,
    project: 'shop',
    environment: 'production',
    manifestId: 'default',
    revision: 1,
    features,
  }) as FeatureConfig;
const rule = (rollout: Rollout): FeaturePolicy => ({ ruleAssignments: [{ id: 'r', rollout }] });

describe('comparing policies', () => {
  test('names what was added, removed and changed, whatever the order of fields', () => {
    const before = { chat: { assign: true, stage: 'x' }, theme: { assign: 'a' } } as const;
    const changes = diffPolicies(
      before as never,
      { chat: { stage: 'x', assign: true }, beta: { assign: true } } as never,
    );
    expect(changes).toEqual([
      { feature: 'beta', after: { assign: true }, warnings: [] },
      { feature: 'theme', before: { assign: 'a' }, warnings: [] },
    ]);
  });
  test('a rollout that is renamed, removed or replaced is still compared', () => {
    const warnings = (before: FeaturePolicy, after?: FeaturePolicy) =>
      diffPolicies({ theme: before }, after ? { theme: after } : {})[0]?.warnings;
    const rollout = { key: 'k', identity: 'subjectId', value: 'a', percentageBps: 5_000 } as const;
    const before = rule(rollout);
    const renamed = { ruleAssignments: [{ id: 'new', rollout: { ...rollout, percentageBps: 9 } }] };
    expect(warnings(before, renamed)).toEqual([{ ruleId: 'new', effect: 'shrinks' }]);
    expect(warnings(before, {})).toEqual([{ ruleId: 'r', effect: 'shrinks' }]);
    expect(warnings(before)).toEqual([{ ruleId: 'r', effect: 'shrinks' }]);
    expect(warnings(before, { ruleAssignments: [{ id: 'r', value: 'b' }] })).toEqual([
      { ruleId: 'r', effect: 'moves' },
    ]);
  });
  test('rollout warnings agree with what happens to people', () => {
    let seed = 7;
    const random = (n: number) => {
      seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0;
      return (seed >>> 8) % n;
    };
    const contexts = Array.from({ length: 400 }, (_, i) => ({
      environment: 'production',
      nowMs: 0,
      subjectId: `user-${i}`,
    }));
    const rollout = (): Rollout => {
      const count = 1 + random(3);
      const weights = Array.from({ length: count }, () => random(4) * 1_000);
      return {
        key: random(12) ? 'k' : 'other',
        identity: 'subjectId',
        allocations: weights.map((weightBps, i) => ({
          value: values[random(8) ? i + 1 : 1 + random(3)] as string,
          weightBps,
        })),
        ...(random(5)
          ? {}
          : { holdout: { key: `h${random(2)}`, percentageBps: random(3) * 1_000 } }),
      };
    };
    const seen = new Map<string, number>();
    for (let i = 0; i < 400; i++) {
      const [before, after] = [rule(rollout()), rule(rollout())];
      const effect = diffPolicies({ theme: before }, { theme: after })[0]?.warnings[0]?.effect;
      seen.set(String(effect), (seen.get(String(effect)) ?? 0) + 1);
      const changes = simulate(
        definitions,
        'shop',
        contexts,
        { config: config({ theme: before }) },
        { config: config({ theme: after }) },
      ).filter((change) => change.before.value !== 'base');
      const moved = changes.filter((change) => change.after.value !== 'base');
      const context = JSON.stringify([before, after]);
      if (effect === undefined) expect([context, changes.length]).toEqual([context, 0]);
      if (effect === 'shrinks') expect([context, moved.length]).toEqual([context, 0]);
    }
    expect([...seen.keys()].sort()).toEqual(['moves', 'reassigns', 'shrinks', 'undefined']);
  });
});

test('segments are compared by what changed, and lists by number', () => {
  const list = (...members: string[]) => ({ identity: 'subjectId', members }) as const;
  const rule = (value: string) => ({ if: { attribute: 'plan', op: 'eq', value } }) as const;
  expect(
    diffSegments({ a: list('1', '2'), b: rule('x') }, { a: list('2', '1'), b: rule('x') }),
  ).toEqual([]);
  expect(
    diffSegments(
      { a: list('1', '2'), b: rule('x'), d: list('1') },
      { a: list('2', '3', '4'), b: rule('y'), c: rule('z') },
    ),
  ).toEqual([
    {
      segment: 'a',
      before: { identity: 'subjectId', size: 2 },
      after: { identity: 'subjectId', size: 3 },
      added: 2,
      removed: 1,
    },
    { segment: 'b', before: rule('x'), after: rule('y') },
    { segment: 'c', after: rule('z') },
    { segment: 'd', before: { identity: 'subjectId', size: 1 }, removed: 1 },
  ]);
});

test('simulation shows only decisions that differ, and refuses invalid input', () => {
  const context = { environment: 'production', nowMs: 0 };
  const tenant = {
    ...config({}),
    tenantId: 't',
    features: { theme: { deny: true } },
  } as never;
  const run = (after: object, contexts: object[] = [context, { ...context, tenantId: 't' }]) =>
    simulate(definitions, 'shop', contexts as never, { config: config({}) }, after);
  expect(run({ config: config({}) })).toEqual([]);
  expect(run({ config: config({}), tenants: [tenant] })).toMatchObject([
    { context: 1, feature: 'theme', before: { available: true }, after: { available: false } },
  ]);
  expect(() => run({ config: config({ nope: {} }) })).toThrow();
  expect(() => run({ tenants: [{ ...(tenant as object), revision: 0 }] })).toThrow();
  expect(() => run({}, [context, { ...context, environment: 'staging' }])).toThrow();
});

test('stale features come with an owner and every reason', () => {
  const stale = (features: Record<string, FeaturePolicy>, now = 0) =>
    Object.fromEntries(
      staleFeatures(definitions, now, config(features)).map(({ feature, reasons }) => [
        feature,
        reasons,
      ]),
    );
  expect(stale({})).toEqual({});
  expect(staleFeatures(definitions, 100)).toEqual([
    { feature: 'theme', owner: 'design', reasons: ['review-due'] },
  ]);
  expect(
    stale(
      {
        theme: { lifecycle: 'deprecated', window: { endMs: 100 }, assign: 'a' },
        chat: { killSwitch: true, killSwitchUntilMs: 50 },
      },
      100,
    ),
  ).toEqual({
    theme: ['review-due', 'end-of-life', 'window-ended', 'same-for-everyone'],
    chat: ['kill-switch-lapsed'],
  });
  const all = { key: 'k', identity: 'subjectId', value: true } as const;
  expect(stale({ chat: rule({ ...all, percentageBps: 10_000 }) })).toEqual({
    chat: ['same-for-everyone'],
  });
  expect(stale({ chat: rule({ ...all, percentageBps: 9_999 }) })).toEqual({});
  // Preferences and tenant assignments come before rules.
  const chat = { kind: 'boolean', default: false, safeDefault: false } as const;
  for (const authority of [{ user: 'eligible-preference' }, { tenant: 'assign' }] as const) {
    const open = defineFeatures({ chat: { ...chat, authority } });
    const everyone = { chat: { ruleAssignments: [{ id: 'r', value: true }] } };
    expect(staleFeatures(open, 0, config(everyone))).toEqual([]);
    expect(staleFeatures(open, 0, config({ chat: { assign: true } })).length).toBe(1);
  }
});
