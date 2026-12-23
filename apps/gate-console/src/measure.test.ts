import { expect, test } from 'bun:test';
import type { FeaturePolicy } from '@joinbud/gate';
import {
  type Experiment,
  enrolment,
  verdict,
  withExperiment,
  withoutExperiment,
} from './measure.ts';

const rule = { id: 'experiment-button', rollout: { key: 'experiment-button' } };
const experiment = { name: 'button', rule } as unknown as Experiment;
const override = {
  id: 'override-1',
  if: { attribute: 'subjectId', op: 'in', value: ['a'] },
  value: true,
};
const other = { id: 'rule-1', value: false };
const ids = (policy: FeaturePolicy) => policy.ruleAssignments?.map(({ id }) => id);

test('an experiment comes after overrides and before other rules', () => {
  const policy = { ruleAssignments: [override, other] } as FeaturePolicy;
  const started = withExperiment(policy, experiment);
  expect(ids(started)).toEqual(['override-1', 'experiment-button', 'rule-1']);
  expect(withoutExperiment(started, experiment)).toEqual(policy);
  expect(withoutExperiment(started, experiment, false)).toEqual({ ...policy, assign: false });
  expect(ids(withExperiment({ ruleAssignments: [override] } as FeaturePolicy, experiment))).toEqual(
    ['override-1', 'experiment-button'],
  );
  expect(withoutExperiment(withExperiment(undefined, experiment), experiment)).toEqual({});
});

test('a value for everyone goes to those who are not in the experiment', () => {
  const policy = { assign: false, ruleAssignments: [override] } as FeaturePolicy;
  const started = withExperiment(policy, experiment);
  expect(started.assign).toBeUndefined();
  // The value was in front of the override before, so that one has no effect now either.
  expect(ids(started)).toEqual(['experiment-button', 'without-button', 'override-1']);
  expect(started.ruleAssignments?.[1]).toEqual({ id: 'without-button', value: false });
  expect(withoutExperiment(started, experiment)).toEqual(policy);
  expect(withoutExperiment(started, experiment, true).assign).toBe(true);
  expect(() => withExperiment({ enforce: true }, experiment)).toThrow('enforced');
});

test('days without new people are shown, too', () => {
  const days = [
    [20_000, [1, 2]],
    [20_002, [0, 4]],
  ] as const;
  const results = { days } as unknown as Parameters<typeof enrolment>[0];
  const points = enrolment(results, 20_003 * 86_400_000);
  expect(points.map(([, count]) => count)).toEqual([3, 0, 4, 0]);
  expect(points[0]?.[0]).toBe('4 Oct');
  expect(enrolment({ days: [] } as unknown as typeof results, 0)).toHaveLength(1);
});

test('a result says no more than the numbers do', () => {
  const say = (better?: number) =>
    verdict({ people: 1, mean: 1, ...(better === undefined ? {} : { better }) });
  expect(say()).toBe('Collecting data');
  expect(say(0.9)).toStartWith('No clear difference, 90%');
  expect(say(1)).toBe('Better, 99.9% chance to beat control');
  expect(say(0.01)).toStartWith('Worse, 1%');
});
