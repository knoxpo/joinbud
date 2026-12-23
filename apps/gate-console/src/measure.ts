// Metrics and experiments as the server gives them, and what they do to the rules of a feature.
import type { FeaturePolicy } from '@joinbud/gate';
import { type ControlPolicy, InputError, type Json } from './policy.ts';

export interface Metric {
  readonly name: string;
  readonly event: string;
  readonly kind: 'happened' | 'count' | 'sum' | 'mean';
  readonly goal: 'up' | 'down';
  readonly description?: string;
}
/** A value with the lower and upper end of its 95 % interval. */
export type Interval = readonly [value: number, low: number, high: number];
/** What one variant did. Everything but the first two is missing for control and too few people. */
export interface Group {
  readonly people: number;
  readonly mean: number;
  /** Chance that it is better than control, from 0 to 1. */
  readonly better?: number;
  readonly difference?: Interval;
  /** The difference as a share of control. */
  readonly lift?: Interval;
}
export interface Results {
  /** For each variant, without those who saw several. */
  readonly people: readonly number[];
  readonly several: number;
  /** Whether later people are not counted, because there are too many. */
  readonly full: boolean;
  readonly splitChance: number;
  readonly sources: { readonly client: number; readonly server: number };
  /** Days since 1970, and new people of each variant on it. */
  readonly days: readonly (readonly [day: number, people: readonly number[]])[];
  readonly metrics: readonly (Metric & { readonly groups: readonly Group[] })[];
}
export interface Experiment {
  readonly name: string;
  readonly status: 'planned' | 'running' | 'ended';
  readonly feature: string;
  readonly hypothesis: string;
  readonly identity: string;
  readonly shareBps: number;
  readonly days: number;
  readonly if?: NonNullable<FeaturePolicy['eligibility']>;
  /** The first is control. */
  readonly variants: readonly { readonly value: Json; readonly weightBps: number }[];
  /** The first decides. */
  readonly metrics: readonly Metric[];
  readonly people: number;
  readonly rule: Rule;
  readonly startedMs?: number;
  readonly endedMs?: number;
  readonly results?: Results;
}
type Rule = NonNullable<FeaturePolicy['ruleAssignments']>[number];
/** Experiments belong to an environment, and never to a tenant. */
const read = (policy: ControlPolicy | undefined) => (policy ?? {}) as FeaturePolicy;

/** Names are part of the id of a rule and of an address. */
export const measureName = /^[a-zA-Z0-9_-]{1,64}$/;
const restOf = ({ name }: Experiment) => `without-${name}`;

export const inExperiment = (policy: ControlPolicy | undefined, { rule }: Experiment) =>
  (read(policy).ruleAssignments ?? []).some(({ id }) => id === rule.id);

/**
 * The rules with the experiment. A value for everyone comes before all rules, so it moves behind
 * the experiment, where those get it who are not in it.
 */
export function withExperiment(
  policy: ControlPolicy | undefined,
  experiment: Experiment,
): FeaturePolicy {
  const { enforce, assign, ruleAssignments = [], ...rest } = read(policy);
  if (enforce !== undefined)
    throw new InputError(
      [],
      'This feature has an enforced value, which comes before every rule. Remove it first.',
    );
  // Values of single people stay in front, unless the one for everyone was in front of them.
  const first = assign === undefined ? ruleAssignments.findIndex((rule) => !isOverride(rule)) : 0;
  const at = first < 0 ? ruleAssignments.length : first;
  return {
    ...rest,
    ruleAssignments: [
      ...ruleAssignments.slice(0, at),
      experiment.rule,
      ...(assign === undefined ? [] : [{ id: restOf(experiment), value: assign }]),
      ...ruleAssignments.slice(at),
    ],
  };
}
const isOverride = ({ id }: Rule) => /^override-\d+$/.test(id);

/** The rules after the experiment: as before it, or with one of its values for everyone. */
export function withoutExperiment(
  policy: ControlPolicy | undefined,
  experiment: Experiment,
  winner?: Json,
): FeaturePolicy {
  const { ruleAssignments = [], ...rest } = read(policy);
  const before = ruleAssignments.find(({ id }) => id === restOf(experiment))?.value;
  const value = winner ?? before;
  const rules = ruleAssignments.filter(
    ({ id }) => id !== experiment.rule.id && id !== restOf(experiment),
  );
  return {
    ...rest,
    ...(rules.length ? { ruleAssignments: rules } : {}),
    ...(value === undefined ? {} : { assign: value }),
  };
}

const DAY = 86_400_000;
const date = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
/** New people of every day since the first, also of the days without any. */
export function enrolment({ days }: Results, until: number): (readonly [string, number])[] {
  const counts = new Map(days.map(([day, all]) => [day, all.reduce((sum, one) => sum + one, 0)]));
  const last = Math.max(Math.floor(until / DAY), ...counts.keys());
  const first = Math.max(Math.min(last, ...counts.keys()), last - 89);
  return Array.from({ length: last - first + 1 }, (_, i) => [
    date.format((first + i) * DAY),
    counts.get(first + i) ?? 0,
  ]);
}

const percent = new Intl.NumberFormat('en', { style: 'percent', maximumFractionDigits: 1 });
const signed = new Intl.NumberFormat('en', {
  style: 'percent',
  maximumFractionDigits: 1,
  signDisplay: 'exceptZero',
});
const plain = new Intl.NumberFormat('en', { maximumSignificantDigits: 4 });
export const sayPercent = (share: number) => percent.format(share);
export const sayLift = (lift: number) => signed.format(lift);

export const kinds: Readonly<Record<Metric['kind'], string>> = {
  happened: 'Share of people who did it',
  count: 'How often a person did it',
  sum: 'Total of its values for a person',
  mean: 'Average of its values for a person',
};
export const sayMean = ({ kind }: Metric, mean: number) =>
  kind === 'happened'
    ? `${sayPercent(mean)} of people`
    : `${plain.format(mean)} ${kind === 'count' ? 'times' : kind === 'sum' ? 'in total' : 'on average'}`;

/** What the numbers say about a variant, and no more than that. */
export function verdict({ better }: Group): string {
  if (better === undefined) return 'Collecting data';
  const chance = Math.min(Math.max(better, 0.001), 0.999);
  const words = better >= 0.975 ? 'Better' : better <= 0.025 ? 'Worse' : 'No clear difference';
  return `${words}, ${sayPercent(chance)} chance to beat control`;
}
