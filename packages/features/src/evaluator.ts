import { type Condition, holds } from './conditions.js';
import type { FeatureConfig, TenantConfig } from './config.js';
import { accepts, type Compiled, type FeatureDefinition } from './definitions.js';
import { type JsonValue, own } from './json.js';

/** Identity and attributes a decision is made for. Owned and vouched for by the host. */
export interface EvaluationContext {
  /** Stable opaque identifier of the signed-in user. */
  readonly subjectId?: string;
  /** Stable identifier the application issued to an anonymous visitor. */
  readonly anonymousId?: string;
  /** Tenant the user acts in. */
  readonly tenantId?: string;
  /** Deployment environment, such as `production`. */
  readonly environment: string;
  /** Release channel, such as `beta`. */
  readonly channel?: string;
  /** Capabilities of the running client. */
  readonly capabilities?: readonly string[];
  /** Attributes declared by the manifest. Undeclared ones are ignored. */
  readonly attributes?: { readonly [name: string]: JsonValue };
  /** Evaluation time in Unix milliseconds. The engine never reads a clock. */
  readonly nowMs: number;
}

/** Whether a decision can be acted on. */
export type DecisionStatus = 'resolved' | 'fallback' | 'unavailable' | 'error';

/** Why a decision has its value. */
export type DecisionReason =
  | 'default'
  | 'static'
  | 'override'
  | 'enforced'
  | 'environment'
  | 'tenant'
  | 'preference'
  | 'rule'
  | 'rollout'
  | 'incompatible-variant'
  | 'not-ready'
  | 'expired'
  | 'kill-switch'
  | 'outside-window'
  | 'not-eligible'
  | 'not-entitled'
  | 'tenant-denied'
  | 'incompatible-client'
  | 'prerequisite'
  | 'conflict'
  | 'unknown-feature'
  /** A server decided it, and this client only shows the result. */
  | 'projected';

/** Who determined a decision. */
export type DecisionSource =
  | 'definition'
  | 'build'
  | 'host'
  | 'policy'
  | 'tenant'
  | 'user'
  | 'server';

/**
 * Immutable result of evaluating one feature.
 * @typeParam T - Value type.
 */
export interface Decision<T = JsonValue> {
  /** Feature key. */
  readonly key: string;
  /** Assigned value, or the safe default while unavailable. */
  readonly value: T;
  /** `resolved` and `fallback` are available; `unavailable` and `error` are not. */
  readonly status: DecisionStatus;
  /** Whether the feature may be used. Check it before activating anything. */
  readonly available: boolean;
  /** Why the feature has this value. */
  readonly reason: DecisionReason;
  /** Who determined the value. */
  readonly source: DecisionSource;
  /** Project configuration revision in effect; 0 before the first one. */
  readonly revision: number;
  /** Tenant configuration revision in effect, when there is one. */
  readonly tenantRevision?: number;
  /** Rule that assigned the value. */
  readonly ruleId?: string;
  /** Selected variant, for variant features. */
  readonly variant?: string;
}

/** One step of a diagnostic trace. */
export interface TraceStep {
  /** Part of the evaluation. */
  readonly stage:
    | 'bootstrap'
    | 'expiry'
    | 'kill-switch'
    | 'window'
    | 'eligibility'
    | 'entitlement'
    | 'tenant'
    | 'capabilities'
    | 'preference'
    | 'rule'
    | 'rollout'
    | 'candidate'
    | 'variant'
    | 'prerequisite'
    | 'group';
  /** What the step concluded. */
  readonly outcome: 'pass' | 'deny' | 'match' | 'miss' | 'unknown' | 'ignored';
  /** Rule, feature or group concerned. */
  readonly id?: string;
  /** Bucket the identity fell into, for rollouts. */
  readonly bucket?: number;
}

/** Everything besides the definitions that a decision depends on. */
export interface Input {
  readonly context: EvaluationContext;
  /** Configuration support, when the engine has a project. */
  readonly project?: Policies;
  readonly config?: FeatureConfig;
  readonly tenant?: TenantConfig;
  readonly preferences: { readonly [key: string]: JsonValue };
  readonly assignments: { readonly [rolloutKey: string]: JsonValue };
  readonly statics: { readonly [key: string]: JsonValue };
  readonly overrides: { readonly [key: string]: JsonValue };
}

/** A decision without its envelope. */
export interface Outcome {
  readonly value: JsonValue;
  readonly status: DecisionStatus;
  readonly reason: DecisionReason;
  readonly source: DecisionSource;
  readonly ruleId?: string;
}

/** Read a condition attribute. Built-in names cannot be shadowed by host attributes. */
export const reader =
  (context: EvaluationContext) =>
  (name: string): JsonValue | undefined => {
    switch (name) {
      case 'subjectId':
      case 'anonymousId':
      case 'tenantId':
      case 'channel':
        return context[name] || undefined;
      case 'environment':
      case 'capabilities':
        return context[name];
      default:
        return own(context.attributes, name);
    }
  };

/** A selected value, before compatibility and dependencies are considered. */
export type Assigned = Omit<Outcome, 'status'>;

/** What a step needs to know about the feature being decided. */
export interface Subject {
  readonly key: string;
  readonly definition: FeatureDefinition;
  readonly input: Input;
  /** Whether a condition is known to hold. */
  test(condition: Condition): boolean | undefined;
  /** Record a gate in the trace, and tell whether it lets the feature through. */
  gate(stage: TraceStep['stage'], open: boolean | undefined): boolean;
  readonly trace?: TraceStep[];
}

/** Evaluation steps that need configuration. Bundled only when `configured` is imported. */
export interface Policies {
  deny(subject: Subject): readonly [DecisionReason, DecisionSource] | undefined;
  assign(subject: Subject): Assigned | undefined;
  rule(subject: Subject): Assigned | undefined;
}

const capable = (needed: readonly string[] | undefined, context: EvaluationContext) =>
  !needed || needed.every((name) => context.capabilities?.includes(name));

/** Whether the context lets a user store a preference for this feature. */
export function mayPrefer(definition: FeatureDefinition, context: EvaluationContext): boolean {
  const { labs } = definition;
  if (!definition.authority?.user || labs?.graduated) return false;
  if (labs?.channels && !labs.channels.includes(context.channel ?? '')) return false;
  return !labs?.eligibility || holds(labs.eligibility, reader(context)) === true;
}

/** Whether a value is one a user may choose. */
export function preferable(definition: FeatureDefinition, value: JsonValue | undefined): boolean {
  if (!accepts(definition, value)) return false;
  const { labs } = definition;
  return (
    !labs ||
    definition.kind !== 'variant' ||
    value === labs.optInVariant ||
    value === labs.optOutVariant
  );
}

/** Decide a feature before its exclusion group is considered (semantics.md, steps 1 to 6). */
function candidate(
  graph: Compiled,
  input: Input,
  i: number,
  decide: (index: number) => Outcome,
  trace?: TraceStep[],
): Outcome {
  const definition = graph.definitions[i];
  const key = graph.keys[i];
  const { context, project } = input;
  const deny = (reason: DecisionReason, source: DecisionSource = 'definition'): Outcome => ({
    value: definition.safeDefault,
    status: 'unavailable',
    reason,
    source,
  });
  const gate = (stage: TraceStep['stage'], open: boolean | undefined) => {
    trace?.push({
      stage,
      outcome: open === undefined ? 'unknown' : open ? 'pass' : 'deny',
    });
    return open === true;
  };
  const test = (condition: Condition) => holds(condition, reader(context));
  const subject: Subject = { key, definition, input, test, gate, trace };

  const denial = project?.deny(subject);
  if (denial) return deny(...denial);
  const { requiredCapabilities: needed } = definition;
  if (needed && !gate('capabilities', capable(needed, context))) return deny('incompatible-client');

  const choose = (): Assigned => {
    const pinned = own(input.statics, key);
    if (pinned !== undefined) return { value: pinned, reason: 'static', source: 'build' };
    const override = own(input.overrides, key);
    if (override !== undefined) return { value: override, reason: 'override', source: 'host' };
    const assigned = project?.assign(subject);
    if (assigned) return assigned;
    const preference = own(input.preferences, key);
    if (preference !== undefined) {
      const permitted = mayPrefer(definition, context) && preferable(definition, preference);
      trace?.push({ stage: 'preference', outcome: permitted ? 'match' : 'ignored' });
      if (permitted) return { value: preference, reason: 'preference', source: 'user' };
    }
    return (
      project?.rule(subject) ?? {
        value: definition.default,
        reason: 'default',
        source: 'definition',
      }
    );
  };
  const chosen = choose();
  trace?.push({ stage: 'candidate', outcome: 'match', id: chosen.reason });
  let outcome: Outcome = { ...chosen, status: 'resolved' };
  if (definition.kind === 'variant') {
    const required = own(definition.variantMetadata, chosen.value as string)?.requiredCapabilities;
    if (required && !gate('variant', capable(required, context)))
      outcome = {
        value: definition.safeDefault,
        status: 'fallback',
        reason: 'incompatible-variant',
        source: 'definition',
      };
  }
  for (const [n, target] of graph.requires[i].entries()) {
    const met = decide(target);
    const holdsHere = met.status !== 'unavailable' && met.value === definition.requires?.[n].equals;
    trace?.push({
      stage: 'prerequisite',
      outcome: holdsHere ? 'pass' : 'deny',
      id: graph.keys[target],
    });
    if (!holdsHere) return deny('prerequisite');
  }
  return outcome;
}

/**
 * Decide one feature, or every member of its exclusion group at once.
 * `decide` supplies final outcomes of prerequisites, which the graph check proved acyclic.
 */
export function evaluate(
  graph: Compiled,
  input: Input,
  i: number,
  decide: (index: number) => Outcome,
  done: (index: number, outcome: Outcome) => void,
  trace?: TraceStep[],
): void {
  const members = graph.groups[i];
  if (!members) {
    done(i, candidate(graph, input, i, decide, trace));
    return;
  }
  let winner: number | undefined;
  for (const member of members) {
    const definition = graph.definitions[member];
    const outcome = candidate(graph, input, member, decide, member === i ? trace : undefined);
    const active =
      outcome.status !== 'unavailable' &&
      (definition.kind === 'boolean'
        ? outcome.value === true
        : definition.group?.activeVariants?.includes(outcome.value as string));
    const loses = active && winner !== undefined;
    if (active) winner ??= member;
    if (member === i && active)
      trace?.push({
        stage: 'group',
        outcome: loses ? 'deny' : 'pass',
        id: graph.keys[winner as number],
      });
    done(
      member,
      loses
        ? {
            value: definition.safeDefault,
            status: 'unavailable',
            reason: 'conflict',
            source: 'definition',
          }
        : outcome,
    );
  }
}
