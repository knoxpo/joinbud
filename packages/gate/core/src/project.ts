import { bucket, type IdentityKind } from './bucket.js';
import { type Condition, holds, segmentsIn } from './conditions.js';
import {
  checkConfig,
  type FeatureConfig,
  type Rollout,
  type RuleAssignment,
  type SegmentMap,
  segmentsOf,
  type TenantConfig,
  type TimeWindow,
} from './config.js';
import { among, type Compiled, spread } from './definitions.js';
import {
  type Assigned,
  type Input,
  type Policies,
  reader,
  type Subject,
  type TraceStep,
} from './evaluator.js';
import { type Issue, type JsonObject, type JsonValue, jsonEqual, own } from './json.js';

/** Outcome of offering a configuration to an engine. */
export type ApplyResult =
  | {
      /** The configuration is in effect. */
      readonly ok: true;
      /** Revision now in effect. */
      readonly revision: number;
      /** Features whose policy differs from the previous revision. */
      readonly changed: readonly string[];
    }
  | {
      /** The previous configuration stays in effect. */
      readonly ok: false;
      /** Why the configuration was refused. */
      readonly code: 'invalid' | 'scope-mismatch' | 'stale-revision';
      /** Problems found, when the configuration is invalid. */
      readonly issues: readonly Issue[];
      /** Revision in effect instead, when a stale one was refused. */
      readonly revision?: number;
    };

/** One tenant's configuration in effect. */
export interface Tenant {
  readonly config: TenantConfig;
  readonly stamps: readonly number[];
}
/** Immutable configuration state. Replacing the reference is the atomic commit. */
export interface State {
  readonly config?: FeatureConfig;
  readonly tenants: ReadonlyMap<string, Tenant>;
  /** Last revision of each forgotten tenant, so that an older one stays refused. */
  readonly floors: ReadonlyMap<string, number>;
  /** Changes whenever the policy a feature depends on changes. */
  readonly stamps: readonly number[];
  /** Last stamp given out. */
  readonly stamp: number;
}
/** What offering a configuration leads to. Without a state, nothing changes. */
export interface Change {
  readonly result: ApplyResult;
  readonly state?: State;
  readonly affected?: ReadonlySet<number>;
}

/**
 * Configuration support for one project. Create it with {@link configured}; its members serve
 * the engine and are not meant to be called or implemented by applications.
 */
export interface Project {
  /** Project whose configuration is accepted. */
  readonly id: string;
  /**
   * Policy evaluation, for the engine.
   * @internal
   */
  readonly policies: Policies;
  /**
   * Check a configuration and derive the next state, for the engine.
   * @internal
   * @param graph - Checked definitions.
   * @param environment - Environment of the engine.
   * @param read - Reads the state in effect.
   * @param input - Configuration of the project or of a tenant.
   * @param tenantId - Tenant it is for.
   */
  admit(
    graph: Compiled,
    environment: string,
    read: () => State,
    input: unknown,
    tenantId?: string,
  ): Change;
  /**
   * Drop the configuration of a tenant, for the engine.
   * @internal
   * @param state - State in effect.
   * @param tenantId - Tenant to forget.
   */
  forget(state: State, tenantId: string): State | undefined;
}

const inside = (window: TimeWindow | undefined, now: number) =>
  !window ||
  ((window.startMs === undefined || now >= window.startMs) &&
    (window.endMs === undefined || now < window.endMs));

const expired = (config: { expiresAtMs?: number } | undefined, now: number) =>
  config?.expiresAtMs !== undefined && now >= config.expiresAtMs;

/** Values a rollout can assign. */
const outcomes = (rollout: Rollout) =>
  rollout.allocations ?? [
    { value: rollout.value as JsonValue, weightBps: rollout.percentageBps as number },
  ];

function assign(rollout: Rollout, input: Input, trace?: TraceStep[]): JsonValue | undefined {
  const { context, config } = input;
  const identity = context[rollout.identity];
  const id = rollout.key;
  if (!identity) {
    trace?.push({ stage: 'rollout', outcome: 'unknown', id });
    return undefined;
  }
  const { project, environment } = config as FeatureConfig;
  const position = (key: string, salt: string, kind: IdentityKind) =>
    bucket(project, environment, key, salt, kind, identity);
  const { holdout } = rollout;
  if (holdout && position(holdout.key, '', rollout.identity) < holdout.percentageBps) {
    trace?.push({ stage: 'rollout', outcome: 'ignored', id: holdout.key });
    return undefined;
  }
  // A stored assignment survives weight changes, but not removal of its value.
  const sticky = own(input.assignments, id);
  if (
    sticky !== undefined &&
    outcomes(rollout).some((option) => option.weightBps > 0 && jsonEqual(option.value, sticky))
  ) {
    trace?.push({ stage: 'rollout', outcome: 'match', id });
    return sticky;
  }
  const at = position(id, rollout.salt ?? '', rollout.identity);
  let end = 0;
  for (const option of outcomes(rollout)) {
    end += option.weightBps;
    if (at < end) {
      trace?.push({ stage: 'rollout', outcome: 'match', id, bucket: at });
      return option.value;
    }
  }
  trace?.push({ stage: 'rollout', outcome: 'miss', id, bucket: at });
  return undefined;
}

/** Whether a condition is known to hold, with the segments of the configuration. */
function test({ context, config }: Input, condition: Condition): boolean | undefined {
  const read = reader(context);
  const member = (name: string): boolean | undefined => {
    const segment = own(config?.segments, name);
    if (!segment) return undefined;
    if ('if' in segment) return holds(segment.if, read, member);
    const identity = read(segment.identity);
    return identity === undefined ? undefined : among(segment.members, identity as string);
  };
  return holds(condition, read, member);
}

function applyRule(rule: RuleAssignment, { input, trace }: Subject): Assigned | undefined {
  const truth = inside(rule.window, input.context.nowMs) && (!rule.if || test(input, rule.if));
  trace?.push({
    stage: 'rule',
    outcome: truth === undefined ? 'unknown' : truth ? 'match' : 'miss',
    id: rule.id,
  });
  if (!truth) return undefined;
  const value = rule.rollout ? assign(rule.rollout, input, trace) : rule.value;
  if (value === undefined) return undefined;
  return {
    value,
    reason: rule.rollout ? 'rollout' : 'rule',
    source: 'policy',
    ruleId: rule.id,
  };
}

const policies: Policies = {
  deny({ key, definition, input, gate }) {
    const { context, config, tenant } = input;
    const now = context.nowMs;
    const policy = own(config?.features, key);
    const local = own(tenant?.features, key);
    if (!config || (definition.authority?.tenant && context.tenantId && !tenant)) {
      const waits =
        definition.bootstrap ?? (definition.authority?.server ? 'unavailable' : 'default');
      if (!gate('bootstrap', waits === 'default')) return ['not-ready', 'definition'];
    }
    if (definition.onExpired !== 'last-known-good') {
      if (config && !gate('expiry', !expired(config, now))) return ['expired', 'policy'];
      if (definition.authority?.tenant && tenant && !gate('expiry', !expired(tenant, now)))
        return ['expired', 'tenant'];
    }
    if (policy) {
      const { killSwitch, killSwitchUntilMs: until, window, eligibility, entitlement } = policy;
      if (killSwitch && !gate('kill-switch', until !== undefined && now >= until))
        return ['kill-switch', 'policy'];
      if (window && !gate('window', inside(window, now))) return ['outside-window', 'policy'];
      if (eligibility && !gate('eligibility', test(input, eligibility)))
        return ['not-eligible', 'policy'];
      if (entitlement && !gate('entitlement', test(input, entitlement)))
        return ['not-entitled', 'policy'];
    }
    if (local && !gate('tenant', !local.deny)) return ['tenant-denied', 'tenant'];
    return undefined;
  },
  assign({ key, input: { config, tenant } }) {
    const policy = own(config?.features, key);
    const local = own(tenant?.features, key);
    if (policy?.enforce !== undefined)
      return { value: policy.enforce, reason: 'enforced', source: 'policy' };
    if (policy?.assign !== undefined)
      return { value: policy.assign, reason: 'environment', source: 'policy' };
    if (local?.assign !== undefined)
      return { value: local.assign, reason: 'tenant', source: 'tenant' };
    return undefined;
  },
  rule(subject) {
    for (const rule of own(subject.input.config?.features, subject.key)?.ruleAssignments ?? []) {
      const assigned = applyRule(rule, subject);
      if (assigned) return assigned;
    }
    return undefined;
  },
};

const difference = (
  graph: Compiled,
  before: JsonObject | undefined,
  after: JsonObject | undefined,
) =>
  graph.keys.flatMap((key, i) => {
    const [a, b] = [own(before, key), own(after, key)];
    return a === b || (a !== undefined && b !== undefined && jsonEqual(a, b)) ? [] : [i];
  });

/** Features whose segments differ, also those of a segment they use. */
function resegmented(graph: Compiled, before: FeatureConfig | undefined, after: FeatureConfig) {
  const [old, now]: SegmentMap[] = [before?.segments ?? {}, after.segments ?? {}];
  const changed = new Set(
    Object.keys(now).filter((name) => {
      const [a, b] = [own(old, name), now[name]];
      return !a || !jsonEqual(a as unknown as JsonValue, b as unknown as JsonValue);
    }),
  );
  if (!changed.size) return [];
  // A chain of segments is no longer than a condition is deep, so this ends soon.
  for (let size = 0; size !== changed.size; ) {
    size = changed.size;
    for (const [name, segment] of Object.entries(now))
      if ('if' in segment && segmentsIn(segment.if).some((used) => changed.has(used)))
        changed.add(name);
  }
  return graph.keys.flatMap((key, i) => {
    const policy = own(after.features, key);
    return policy && segmentsOf([policy]).some((name) => changed.has(name)) ? [i] : [];
  });
}

/**
 * Let an engine evaluate against a project's configuration. A separate function, so that a
 * client with only local definitions does not bundle targeting, rollouts and their validation.
 * @param id - Project whose configuration is accepted.
 * @returns The value for the `project` option of `createFeatures`.
 */
export function configured(id: string): Project {
  return Object.freeze({
    id,
    policies,
    admit(graph, environment, read, input, tenantId) {
      const refuse = (
        code: 'invalid' | 'scope-mismatch',
        issues: readonly Issue[] = [],
      ): Change => ({ result: { ok: false, code, issues } });
      const checked = checkConfig(input, graph, tenantId !== undefined);
      if (!checked.ok) return refuse('invalid', checked.issues);
      const config = checked.value;
      // Read only now: a proxy may have run code, and so changed the state, while it was copied.
      const state = read();
      if (
        config.project !== id ||
        config.environment !== environment ||
        ('tenantId' in config && config.tenantId !== tenantId)
      )
        return refuse('scope-mismatch');
      const tenant = 'tenantId' in config ? state.tenants.get(config.tenantId) : undefined;
      const old = 'tenantId' in config ? tenant?.config : state.config;
      // A forgotten tenant's last revision may be loaded again, but nothing older.
      const floor = old ? old.revision + 1 : tenantId && state.floors.get(tenantId);
      if (floor && config.revision < floor)
        return {
          result: { ok: false, code: 'stale-revision', issues: [], revision: old?.revision },
        };
      const changed = [
        ...new Set([
          ...difference(
            graph,
            old?.features as unknown as JsonObject,
            config.features as unknown as JsonObject,
          ),
          ...('tenantId' in config ? [] : resegmented(graph, state.config, config)),
        ]),
      ].sort((a, b) => a - b);
      // Arrival and expiry change every feature that waits for them, whatever its policy says.
      const everything = !old || old.expiresAtMs !== config.expiresAtMs;
      const affected = spread(graph, everything ? graph.keys.keys() : changed);
      const stamp = state.stamp + 1;
      const restamp = (stamps?: readonly number[]) =>
        graph.keys.map((_, i) => (affected.has(i) ? stamp : (stamps?.[i] ?? 0)));
      const next: State =
        'tenantId' in config
          ? {
              ...state,
              stamp,
              tenants: new Map(state.tenants).set(config.tenantId, {
                config,
                stamps: restamp(tenant?.stamps),
              }),
            }
          : { ...state, stamp, config, stamps: restamp(state.stamps) };
      return {
        result: {
          ok: true,
          revision: config.revision,
          changed: Object.freeze(changed.map((i) => graph.keys[i])),
        },
        state: next,
        affected,
      };
    },
    forget(state, tenantId) {
      const old = state.tenants.get(tenantId);
      if (!old) return undefined;
      const tenants = new Map(state.tenants);
      tenants.delete(tenantId);
      return {
        ...state,
        tenants,
        floors: new Map(state.floors).set(tenantId, old.config.revision),
      };
    },
  } satisfies Project);
}
