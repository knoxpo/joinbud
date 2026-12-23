import {
  type FeatureConfig,
  type FeaturePolicy,
  type ListSegment,
  type Rollout,
  type RuleSegment,
  type SegmentMap,
  type TenantConfig,
  type TenantPolicy,
  usedSegments,
} from './config.js';
import type { FeatureDefinition, FeatureManifest } from './definitions.js';
import { createFeatures } from './engine.js';
import type { Decision, EvaluationContext } from './evaluator.js';
import { FeaturesError, type JsonValue, jsonEqual, own } from './json.js';
import { configured } from './project.js';

export { usedSegments };

/** Policies by feature key, of a project or of a tenant. */
export interface PolicyMap {
  /** Policy of one feature. */
  readonly [key: string]: FeaturePolicy | TenantPolicy;
}

/**
 * How a changed rollout moves people who already have an assignment. Looks at one rollout alone:
 * a rule before it can also take people over. {@link simulate} shows the combined effect.
 */
export interface RolloutWarning {
  /** Rule that contains the rollout, or contained it if it is gone. */
  readonly ruleId: string;
  /**
   * `reassigns` when everyone is assigned anew, `moves` when some people get another value, and
   * `shrinks` when some people lose the value, also because the rollout was removed.
   */
  readonly effect: 'reassigns' | 'moves' | 'shrinks';
}

/** Difference in the policy of one feature. */
export interface PolicyChange {
  /** Feature key. */
  readonly feature: string;
  /** Previous policy, if there was one. */
  readonly before?: FeaturePolicy | TenantPolicy;
  /** New policy, if there is one. */
  readonly after?: FeaturePolicy | TenantPolicy;
  /** Rollouts whose change affects people who already have an assignment. */
  readonly warnings: readonly RolloutWarning[];
}

const shares = ({ allocations, value, percentageBps = 0 }: Rollout) =>
  allocations ?? [{ value: value as JsonValue, weightBps: percentageBps }];

function effectOf(before: Rollout, after: Rollout): RolloutWarning['effect'] | undefined {
  if (
    before.key !== after.key ||
    before.identity !== after.identity ||
    (before.salt ?? '') !== (after.salt ?? '')
  )
    return 'reassigns';
  // Shares are laid end to end. Whoever is at a place keeps the value only if it is there still.
  const at = (rollout: Rollout, place: number) => {
    let end = 0;
    for (const { value, weightBps } of shares(rollout)) {
      end += weightBps;
      if (place < end) return value;
    }
    return undefined;
  };
  let effect: RolloutWarning['effect'] | undefined;
  for (const rollout of [before, after]) {
    let start = 0;
    for (const { weightBps } of [{ weightBps: 0 }, ...shares(rollout)]) {
      start += weightBps;
      const [had, has] = [at(before, start), at(after, start)];
      if (had === undefined) continue;
      if (has === undefined) effect = 'shrinks';
      else if (!jsonEqual(had, has)) return 'moves';
    }
  }
  if (effect) return effect;
  const [held, holds] = [before.holdout, after.holdout];
  if (holds?.percentageBps && holds.key !== held?.key) return 'shrinks';
  return (holds?.percentageBps ?? 0) > (held?.percentageBps ?? 0) ? 'shrinks' : undefined;
}

function rolloutWarnings(before: FeaturePolicy, after: FeaturePolicy): RolloutWarning[] {
  const rules = after.ruleAssignments ?? [];
  return (before.ruleAssignments ?? []).flatMap(({ id, rollout }) => {
    if (!rollout) return [];
    const rule =
      rules.find((other) => other.id === id) ??
      rules.find((other) => other.rollout?.key === rollout.key);
    if (!rule) return [{ ruleId: id, effect: 'shrinks' as const }];
    const effect = rule.rollout ? effectOf(rollout, rule.rollout) : 'moves';
    return effect ? [{ ruleId: rule.id, effect }] : [];
  });
}

/**
 * Compare two sets of policies.
 * @param before - Policies in effect.
 * @param after - Policies to compare with them.
 * @returns One entry for each feature whose policy differs, sorted by key.
 */
export function diffPolicies(before: PolicyMap, after: PolicyMap): readonly PolicyChange[] {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].sort().flatMap((feature) => {
    const [old, now] = [own(before, feature), own(after, feature)];
    if (old && now && jsonEqual(old as unknown as JsonValue, now as unknown as JsonValue))
      return [];
    return [
      {
        feature,
        ...(old ? { before: old } : {}),
        ...(now ? { after: now } : {}),
        warnings: rolloutWarnings((old ?? {}) as FeaturePolicy, (now ?? {}) as FeaturePolicy),
      },
    ];
  });
}

/** A segment without the identifiers of people. */
export type SegmentSummary =
  | RuleSegment
  | (Omit<ListSegment, 'members'> & {
      /** Number of members. */
      readonly size: number;
    });

/** Difference in one segment. */
export interface SegmentChange {
  /** Name of the segment. */
  readonly segment: string;
  /** Previous segment, if there was one. */
  readonly before?: SegmentSummary;
  /** New segment, if there is one. */
  readonly after?: SegmentSummary;
  /** Members that a list gained. */
  readonly added?: number;
  /** Members that a list lost. */
  readonly removed?: number;
}

/**
 * Compare two sets of segments. Lists are counted, so that the result names nobody.
 * @param before - Segments in effect.
 * @param after - Segments to compare with them.
 * @returns One entry for each segment that differs, sorted by name.
 */
export function diffSegments(before: SegmentMap, after: SegmentMap): readonly SegmentChange[] {
  const members = (map: SegmentMap, name: string) => {
    const segment = own(map, name);
    return segment && 'members' in segment ? segment.members : [];
  };
  const summary = (map: SegmentMap, name: string): SegmentSummary | undefined => {
    const segment = own(map, name);
    if (!segment || !('members' in segment)) return segment;
    const { members, ...rest } = segment;
    return { ...rest, size: members.length };
  };
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].sort().flatMap((segment) => {
    const [had, has] = [before, after].map((map) => new Set(members(map, segment)));
    const added = [...has].filter((id) => !had.has(id)).length;
    const removed = [...had].filter((id) => !has.has(id)).length;
    const [old, now] = [summary(before, segment), summary(after, segment)];
    const same = old && now && jsonEqual(old as unknown as JsonValue, now as unknown as JsonValue);
    if (same && !added && !removed) return [];
    return [
      {
        segment,
        ...(old ? { before: old } : {}),
        ...(now ? { after: now } : {}),
        ...(added ? { added } : {}),
        ...(removed ? { removed } : {}),
      },
    ];
  });
}

/** Configuration to evaluate with. */
export interface Candidate {
  /** Project configuration. Without one, the engine has none yet. */
  readonly config?: FeatureConfig;
  /** Configuration of tenants. */
  readonly tenants?: readonly TenantConfig[];
}

/** A decision that a new configuration changes. */
export interface DecisionChange {
  /** Position of the context in the input. */
  readonly context: number;
  /** Feature key. */
  readonly feature: string;
  /** Decision with the previous configuration. */
  readonly before: Decision;
  /** Decision with the new configuration. */
  readonly after: Decision;
}

/**
 * Evaluate every feature for given contexts with two configurations. Nothing is applied or
 * reported elsewhere.
 * @param manifest - Current definitions.
 * @param project - Project identifier.
 * @param contexts - Contexts of one environment.
 * @param before - Configuration in effect.
 * @param after - Configuration to try.
 * @returns The decisions whose value or availability differs.
 * @throws {@link FeaturesError} when a configuration or a context is invalid.
 */
export function simulate(
  manifest: FeatureManifest,
  project: string,
  contexts: readonly EvaluationContext[],
  before: Candidate,
  after: Candidate,
): readonly DecisionChange[] {
  const environment = contexts[0]?.environment;
  if (environment === undefined) return [];
  const engine = ({ config, tenants = [] }: Candidate) => {
    const features = createFeatures({
      definitions: manifest,
      project: configured(project),
      environment,
      ...(config ? { config } : {}),
    });
    for (const tenant of tenants)
      if (!features.apply(tenant, tenant.tenantId).ok)
        throw new FeaturesError('invalid-config', `Invalid configuration of a tenant`);
    return features;
  };
  const [old, now] = [engine(before), engine(after)];
  const keys = Object.keys(manifest.features);
  return contexts.flatMap((context, i) => {
    const [a, b] = [old.scope(context), now.scope(context)];
    return keys.flatMap((feature) => {
      const [was, is] = [a.lookup(feature), b.lookup(feature)];
      return was.available === is.available && jsonEqual(was.value, is.value)
        ? []
        : [{ context: i, feature, before: was, after: is }];
    });
  });
}

/** Why a feature may need attention. */
export type StaleReason =
  | 'review-due'
  | 'end-of-life'
  | 'window-ended'
  | 'kill-switch-lapsed'
  | 'same-for-everyone';

/** A feature that may need attention. */
export interface StaleFeature {
  /** Feature key. */
  readonly feature: string;
  /** Team that owns it. */
  readonly owner?: string;
  /** Every reason that applies. */
  readonly reasons: readonly StaleReason[];
}

/** Whether every eligible person gets the same value, so that the feature decides nothing. */
function settled(
  { enforce, assign, ruleAssignments: [first] = [] }: FeaturePolicy,
  { authority }: FeatureDefinition,
): boolean {
  if (enforce !== undefined || assign !== undefined) return true;
  // These come before rules.
  if (authority?.user || authority?.tenant === 'assign') return false;
  if (!first || first.if || first.window) return false;
  return first.rollout
    ? !first.rollout.holdout && shares(first.rollout).some(({ weightBps }) => weightBps === 10_000)
    : true;
}

/**
 * Find features that are due for review or removal.
 * @param manifest - Current definitions.
 * @param nowMs - Current time in Unix milliseconds.
 * @param config - Project configuration in effect.
 * @returns The features found, with their owners.
 */
export function staleFeatures(
  manifest: FeatureManifest,
  nowMs: number,
  config?: FeatureConfig,
): readonly StaleFeature[] {
  return Object.entries(manifest.features).flatMap(([feature, definition]) => {
    const policy = own(config?.features ?? {}, feature) ?? {};
    const past = (time: number | undefined) => time !== undefined && time <= nowMs;
    const lifecycle = policy.lifecycle ?? definition.lifecycle ?? 'ga';
    const found: Record<StaleReason, boolean> = {
      'review-due': past(definition.reviewAtMs),
      'end-of-life': ['deprecated', 'retired', 'archived'].includes(lifecycle),
      'window-ended': past(policy.window?.endMs),
      'kill-switch-lapsed': policy.killSwitch === true && past(policy.killSwitchUntilMs),
      'same-for-everyone': settled(policy, definition),
    };
    const reasons = (Object.keys(found) as StaleReason[]).filter((reason) => found[reason]);
    const { owner } = definition;
    return reasons.length ? [{ feature, ...(owner ? { owner } : {}), reasons }] : [];
  });
}
