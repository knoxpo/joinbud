import type { IdentityKind } from './bucket.js';
import { type Condition, checkCondition, type Known, type Size, segmentsIn } from './conditions.js';
import {
  accepts,
  any,
  type Compiled,
  checkShape,
  compile,
  type FeatureDefinition,
  type FeatureManifest,
  flag,
  integer,
  type Lifecycle,
  lifecycles,
  listOf,
  oneOf,
  type Shape,
  text,
  variantPattern,
} from './definitions.js';
import {
  Check,
  copyJson,
  type Issue,
  type IssueCode,
  isObject,
  type JsonObject,
  type JsonValue,
  join,
  limits,
  own,
  unsafeKeys,
} from './json.js';

/** Half-open time window: `startMs <= now < endMs`. */
export interface TimeWindow {
  /** First moment inside the window, in Unix milliseconds. */
  readonly startMs?: number;
  /** First moment after the window, in Unix milliseconds. */
  readonly endMs?: number;
}

/** One weighted outcome of a rollout. */
export interface Allocation {
  /** Value assigned. */
  readonly value: JsonValue;
  /** Share in basis points. Shares may total less than 10000; the rest is not assigned. */
  readonly weightBps: number;
}

/** Subjects withheld from every rollout that names the same holdout. */
export interface Holdout {
  /** Shared name of the holdout. */
  readonly key: string;
  /** Withheld share in basis points. */
  readonly percentageBps: number;
}

/** Stable assignment of a share of identities. */
export interface Rollout {
  /** Names the assignment. Changing it reassigns everyone; changing anything else does not. */
  readonly key: string;
  /** Identity the assignment follows. Without one the rule does not apply. */
  readonly identity: IdentityKind;
  /** Extra hash input. Defaults to empty. */
  readonly salt?: string;
  /** Share receiving `value`, in basis points. */
  readonly percentageBps?: number;
  /** Value for the selected share. */
  readonly value?: JsonValue;
  /** Weighted outcomes, instead of `percentageBps` and `value`. Order matters. */
  readonly allocations?: readonly Allocation[];
  /** Holdout that takes precedence over this rollout. */
  readonly holdout?: Holdout;
}

/** One ordered targeting rule. The first rule that assigns a value wins. */
export interface RuleAssignment {
  /** Unique within the feature. */
  readonly id: string;
  /** Condition that must be known to hold. Absent means always. */
  readonly if?: Condition;
  /** When the rule applies. */
  readonly window?: TimeWindow;
  /** Value to assign. */
  readonly value?: JsonValue;
  /** Gradual assignment, instead of `value`. */
  readonly rollout?: Rollout;
}

/** Project policy for one feature. */
export interface FeaturePolicy {
  /** Makes the feature unavailable to everyone. False grants nothing. */
  readonly killSwitch?: boolean;
  /** When an active kill switch lapses, in Unix milliseconds. Absent means never. */
  readonly killSwitchUntilMs?: number;
  /** When the feature may be available. */
  readonly window?: TimeWindow;
  /** Condition for the whole feature. Unknown counts as not eligible. */
  readonly eligibility?: Condition;
  /** Like `eligibility`, reported separately so an application can offer an upgrade. */
  readonly entitlement?: Condition;
  /** Value enforced over every other assignment. Needs `authority.server`. */
  readonly enforce?: JsonValue;
  /** Value for this environment, below `enforce` and above tenant and user choices. */
  readonly assign?: JsonValue;
  /** Ordered targeting rules. */
  readonly ruleAssignments?: readonly RuleAssignment[];
  /** Descriptive stage. Never changes evaluation. */
  readonly lifecycle?: Lifecycle;
}

/** Fields shared by project and tenant configuration. */
export interface ConfigEnvelope {
  /** Version of the portable format. 2 if and only if it has segments, which tenants never do. */
  readonly schemaVersion: 1 | 2;
  /** Increases with every publication, including rollbacks. */
  readonly revision: number;
  /** Project the configuration belongs to. */
  readonly project: string;
  /** Environment the configuration belongs to. */
  readonly environment: string;
  /** Manifest the configuration was written for. */
  readonly manifestId: string;
  /** Publication time in Unix milliseconds. */
  readonly issuedAtMs?: number;
  /** When the configuration stops being trusted, in Unix milliseconds. */
  readonly expiresAtMs?: number;
  /** Revision whose content this one restores. */
  readonly rollbackOf?: number;
}

/** People who fulfil a condition. */
export interface RuleSegment {
  /** What the segment is for. */
  readonly description?: string;
  /** Condition for being in the segment. It may use other segments. */
  readonly if: Condition;
}

/** People who are on a list. */
export interface ListSegment {
  /** What the segment is for. */
  readonly description?: string;
  /** Identity the members are given by. */
  readonly identity: IdentityKind;
  /** Identifiers of the members, each once. Without an identity, membership is unknown. */
  readonly members: readonly string[];
}

/** Named group of people that conditions refer to. */
export type Segment = RuleSegment | ListSegment;

/** Segments by name. */
export interface SegmentMap {
  /** One segment. */
  readonly [name: string]: Segment;
}

/** Complete project configuration at one revision. */
export interface FeatureConfig extends ConfigEnvelope {
  /** Segments that conditions use. A list cannot decide a `client-resolved` feature. */
  readonly segments?: SegmentMap;
  /** Policy by feature key. */
  readonly features: { readonly [key: string]: FeaturePolicy };
}

/** What a tenant decided about one feature. */
export interface TenantPolicy {
  /** Denies the feature to the tenant. */
  readonly deny?: boolean;
  /** Value for the tenant. Needs `authority.tenant` to be `assign`. */
  readonly assign?: JsonValue;
}

/** Complete configuration of one tenant at one revision. */
export interface TenantConfig extends ConfigEnvelope {
  /** Tenant the configuration belongs to. */
  readonly tenantId: string;
  /** Policy by feature key. */
  readonly features: { readonly [key: string]: TenantPolicy };
}

/**
 * Outcome of validating untrusted input.
 * @typeParam T - Validated type.
 */
export type Validation<T> =
  | {
      /** The input is valid. */
      readonly ok: true;
      /** Frozen copy of the input. */
      readonly value: T;
    }
  | {
      /** The input is invalid. */
      readonly ok: false;
      /** Every problem found. */
      readonly issues: readonly Issue[];
    };

/** Members of one segment that lists them. */
const memberLimit = 50_000;
const maxTime = 8_640_000_000_000_000;
const time = integer(0, maxTime);

const identity = oneOf('subjectId', 'anonymousId', 'tenantId');

const checkWindow = (value: JsonValue, path: string, check: Check) => {
  const before = check.count;
  checkShape(value, path, { startMs: time, endMs: time }, check);
  if (check.count > before) return;
  const { startMs, endMs } = value as TimeWindow;
  if (startMs === undefined && endMs === undefined) check.report(path, 'missing-field');
  else if (startMs !== undefined && endMs !== undefined && startMs >= endMs)
    check.report(path, 'range');
};

const envelope: Shape = {
  'schemaVersion!': (value, path, check) => {
    if (value !== 1) check.report(path, 'unsupported-version');
  },
  'revision!': integer(1),
  'project!': text,
  'environment!': text,
  'manifestId!': text,
  issuedAtMs: time,
  expiresAtMs: time,
  rollbackOf: integer(1),
  'features!': any,
};

/** Exactly one of two fields must be present. */
function exclusive(input: JsonObject, a: string, b: string, path: string, check: Check): void {
  const both = Object.hasOwn(input, a) && Object.hasOwn(input, b);
  if (both) check.report(path, 'ambiguous');
  else if (!Object.hasOwn(input, a) && !Object.hasOwn(input, b))
    check.report(path, 'missing-field');
}

/** Check every segment, and return what a condition may refer to. */
function checkSegments(segments: JsonValue, graph: Compiled, check: Check): Known {
  const { attributes } = graph;
  if (!isObject(segments)) {
    check.report('segments', 'type');
    return { attributes };
  }
  const sizes = new Map<string, Size>();
  const open = new Set<string>();
  const sizeOf = (name: string): Size | IssueCode => {
    const done = sizes.get(name);
    if (done) return done;
    if (!Object.hasOwn(segments, name)) return 'unknown-segment';
    if (open.has(name)) return 'cycle';
    if (open.size === limits.conditionDepth) return 'limit';
    const path = join('segments', name);
    const input = segments[name];
    const listed = isObject(input) && !Object.hasOwn(input, 'if');
    const size: Size = { nodes: 0, listed };
    open.add(name);
    if (!variantPattern.test(name)) check.report(path, 'invalid-key');
    checkShape(
      input,
      path,
      listed
        ? { description: text, 'identity!': identity, 'members!': listOf(text) }
        : {
            description: text,
            'if!': (condition, at) => checkCondition(condition, at, known, check, 1, size),
          },
      check,
    );
    open.delete(name);
    sizes.set(name, size);
    return size;
  };
  const known: Known = {
    attributes,
    visit(input, path, depth, count) {
      const { segment } = input;
      const at = join(path, 'segment');
      const deep = (to: number) => {
        count.depth = Math.max(count.depth ?? 0, to);
      };
      deep(depth);
      if (segment === undefined) return false;
      if (Object.keys(input).length !== 1) check.report(path, 'unknown-field');
      const size = typeof segment === 'string' ? sizeOf(segment) : 'type';
      if (typeof size === 'string') {
        check.report(at, size);
        return true;
      }
      // The limits hold as if the condition of the segment stood here.
      count.nodes += size.nodes;
      deep(depth + (size.depth ?? 0));
      count.listed ||= size.listed;
      if (count.nodes > limits.conditions || (count.depth ?? 0) > limits.conditionDepth)
        check.report(at, 'limit');
      return true;
    },
  };
  for (const name of Object.keys(segments)) sizeOf(name);
  return known;
}

function policyShape(definition: FeatureDefinition, known: Known): Shape {
  const value = (input: JsonValue, path: string, check: Check) => {
    if (!accepts(definition, input)) check.report(path, 'invalid-value');
  };
  const condition = (input: JsonValue, path: string, check: Check) => {
    const size: Size = { nodes: 0 };
    checkCondition(input, path, known, check, 1, size);
    // The configuration of clients is public, and a list of people must not be.
    if (size.listed && definition.visibility === 'client-resolved') check.report(path, 'authority');
  };
  const share = integer(0, 10_000);
  const rollout = (input: JsonValue, path: string, check: Check) => {
    checkShape(
      input,
      path,
      {
        'key!': (key, at) => {
          text(key, at, check);
          // Hosts store assignments under this name.
          if (unsafeKeys.has(key as string)) check.report(at, 'invalid-key');
        },
        'identity!': identity,
        salt: (salt, at) => {
          if (typeof salt !== 'string') check.report(at, 'type');
        },
        percentageBps: share,
        value,
        allocations: (list, at) => {
          if (!Array.isArray(list) || !list.length) return check.report(at, 'type');
          let total = 0;
          list.forEach((item: JsonValue, i) => {
            checkShape(item, join(at, i), { 'value!': value, 'weightBps!': share }, check);
            if (isObject(item) && typeof item.weightBps === 'number') total += item.weightBps;
          });
          if (total > 10_000) check.report(at, 'range');
        },
        holdout: (item, at) =>
          void checkShape(item, at, { 'key!': text, 'percentageBps!': share }, check),
      },
      check,
    );
    if (!isObject(input)) return;
    exclusive(input, 'percentageBps', 'allocations', path, check);
    if (Object.hasOwn(input, 'percentageBps') !== Object.hasOwn(input, 'value'))
      check.report(path, 'missing-field');
  };
  return {
    killSwitch: flag,
    killSwitchUntilMs: time,
    window: checkWindow,
    eligibility: condition,
    entitlement: condition,
    enforce: (input, path, check) => {
      if (!definition.authority?.server) check.report(path, 'authority');
      value(input, path, check);
    },
    assign: value,
    ruleAssignments: (input, path, check) => {
      if (!Array.isArray(input)) return check.report(path, 'type');
      if (input.length > limits.rules) return check.report(path, 'limit');
      const ids = new Set<JsonValue>();
      input.forEach((rule: JsonValue, i) => {
        const at = join(path, i);
        checkShape(
          rule,
          at,
          { 'id!': text, if: condition, window: checkWindow, value, rollout },
          check,
        );
        if (!isObject(rule)) return;
        exclusive(rule, 'value', 'rollout', at, check);
        if (ids.has(rule.id)) check.report(join(at, 'id'), 'duplicate-id');
        ids.add(rule.id);
      });
    },
    lifecycle: oneOf(...lifecycles),
  };
}

function tenantShape(definition: FeatureDefinition): Shape {
  return {
    deny: (input, path, check) => {
      if (!definition.authority?.tenant) check.report(path, 'authority');
      flag(input, path, check);
    },
    assign: (input, path, check) => {
      if (definition.authority?.tenant !== 'assign') check.report(path, 'authority');
      if (!accepts(definition, input)) check.report(path, 'invalid-value');
    },
  };
}

/** Check configuration. A `tenantId` field decides which kind it is, unless the caller does. */
export function checkConfig(
  input: unknown,
  graph: Compiled,
  expected?: boolean,
): Validation<FeatureConfig | TenantConfig> {
  const check = new Check();
  check.items = (path, depth) =>
    depth === 3 && path.startsWith('segments.') && path.endsWith('.members')
      ? memberLimit
      : undefined;
  const data = copyJson(input, '', check);
  const tenant = expected ?? (isObject(data) && Object.hasOwn(data, 'tenantId'));
  if (!check.issues.length) {
    const second = !tenant && isObject(data) && data.schemaVersion === 2;
    const more: Shape = tenant ? { 'tenantId!': text } : second ? { 'segments!': any } : {};
    checkShape(
      data,
      '',
      { ...envelope, ...more, ...(second ? { 'schemaVersion!': any } : {}) },
      check,
    );
  }
  if (isObject(data) && !check.issues.length) {
    if (data.manifestId !== graph.manifest.id) check.report('manifestId', 'invalid-value');
    const { features, segments } = data;
    const known =
      segments === undefined
        ? { attributes: graph.attributes }
        : checkSegments(segments, graph, check);
    if (!isObject(features)) check.report('features', 'type');
    else
      for (const key of Object.keys(features)) {
        const path = join('features', key);
        const definition = graph.definitions[graph.index.get(key) ?? -1];
        if (!definition) check.report(path, 'unknown-feature');
        else
          checkShape(
            features[key],
            path,
            tenant ? tenantShape(definition) : policyShape(definition, known),
            check,
          );
      }
  }
  return check.issues.length
    ? { ok: false, issues: Object.freeze(check.issues) }
    : { ok: true, value: data as unknown as FeatureConfig };
}

/** Names of the segments that policies use directly. */
export const segmentsOf = (policies: readonly FeaturePolicy[]): string[] =>
  policies.flatMap(({ eligibility, entitlement, ruleAssignments = [] }) =>
    [eligibility, entitlement, ...ruleAssignments.map((rule) => rule.if)].flatMap(segmentsIn),
  );

/**
 * Names of the segments that decide features, directly or through other segments.
 * @param segments - Segments of a configuration.
 * @param policies - Policies of the features.
 * @returns Every name once.
 */
export function usedSegments(
  segments: SegmentMap,
  policies: readonly FeaturePolicy[],
): ReadonlySet<string> {
  const used = new Set(segmentsOf(policies));
  for (const name of used) {
    const segment = own(segments, name);
    if (segment && 'if' in segment) for (const next of segmentsIn(segment.if)) used.add(next);
  }
  return used;
}

/**
 * Validate project configuration against a manifest without applying it.
 * @param manifest - Definitions the configuration is for.
 * @param input - Untrusted configuration.
 * @returns A frozen copy, or every problem found.
 */
export function validateConfig(
  manifest: FeatureManifest,
  input: unknown,
): Validation<FeatureConfig> {
  return checkConfig(input, compile(manifest), false) as Validation<FeatureConfig>;
}

/**
 * Validate tenant configuration against a manifest without applying it.
 * @param manifest - Definitions the configuration is for.
 * @param input - Untrusted configuration.
 * @returns A frozen copy, or every problem found.
 */
export function validateTenantConfig(
  manifest: FeatureManifest,
  input: unknown,
): Validation<TenantConfig> {
  return checkConfig(input, compile(manifest), true) as Validation<TenantConfig>;
}
