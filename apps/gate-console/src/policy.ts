// Policies as a form edits them, and as people read them.
import type {
  FeatureDefinition,
  FeatureManifest,
  FeaturePolicy,
  ListSegment,
  SegmentMap,
} from '@joinbud/gate';
import type { PolicyMap } from '@joinbud/gate/analysis';
import { canonicalJson, parseJson } from '@joinbud/gate/schema';

export type Json = NonNullable<FeaturePolicy['assign']>;
export type ControlPolicy = PolicyMap[string];
export type Attributes = FeatureManifest['attributes'];
type Policy = FeaturePolicy & { readonly deny?: boolean };
type Rule = NonNullable<FeaturePolicy['ruleAssignments']>[number];
type Condition = NonNullable<FeaturePolicy['eligibility']>;
/** A segment as reviews have it: the members of a list that the server stores are not there. */
export type Segment =
  | SegmentMap[string]
  | { readonly description?: string; readonly identity: ListSegment['identity'] };
export type Segments = Readonly<Record<string, Segment>>;
type Leaf = Extract<Condition, { attribute: string }>;

/** What is wrong with one input. */
export class InputError extends Error {
  readonly path: readonly (string | number)[];
  constructor(path: readonly (string | number)[], message: string) {
    super(message);
    this.path = path;
  }
}

/** A value of a map, and nothing of its prototype. */
export const own = <T>(map: { readonly [key: string]: T }, key: string) =>
  Object.hasOwn(map, key) ? map[key] : undefined;

/** In the place of an attribute, for a condition about a segment. No attribute can have this name. */
export const segmentChoice = '@segment';

export interface ComparisonForm {
  attribute: string;
  op: string;
  value: string;
  /** For a comparison with several values. */
  values: readonly string[];
  /** `not` or empty. */
  negate: string;
}
export interface ConditionForm {
  /** `json` is for nested conditions, which the form cannot show. */
  mode: string;
  items: ComparisonForm[];
  json: string;
}
export interface RuleForm {
  id: string;
  when: ConditionForm;
  /** One value for all, for a share, or several values with a share each. */
  how: string;
  value: string;
  percent: string;
  parts: { value: string; percent: string }[];
  identity: string;
  key: string;
  salt: string;
  holdoutKey: string;
  holdoutPercent: string;
  start: string;
  end: string;
}
export interface PolicyForm {
  /** `rules`, `assign`, `enforce`, or for a tenant `deny`. */
  everyone: string;
  value: string;
  rules: RuleForm[];
  eligibility: ConditionForm;
  entitlement: ConditionForm;
  start: string;
  end: string;
  lifecycle: string;
}

const same = (a: unknown, b: unknown) => canonicalJson(a ?? null) === canonicalJson(b ?? null);

/** Read JSON that somebody typed. Repeated fields are refused, which JSON.parse would hide. */
export function readJson(text: string, path: readonly (string | number)[] = []): unknown {
  const parsed = parseJson(text);
  if (parsed.ok) return parsed.value;
  throw new InputError(path, 'This is not valid JSON.');
}

export function valueText(definition: FeatureDefinition, value: unknown): string {
  if (value === undefined) return '';
  return definition.kind === 'json' ? JSON.stringify(value, null, 2) : String(value);
}

export function readValue(
  definition: FeatureDefinition,
  text: string,
  path: readonly (string | number)[],
): unknown {
  if (definition.kind === 'boolean') return text === 'true';
  if (definition.kind === 'number') return readNumber(text, path);
  if (definition.kind === 'json') return readJson(text, path);
  if (definition.kind === 'variant' && !definition.variants.includes(text))
    throw new InputError(path, 'Choose a value.');
  return text;
}

export function readNumber(text: string, path: readonly (string | number)[]): number {
  const number = Number(text);
  if (text.trim() && Number.isFinite(number)) return number;
  throw new InputError(path, 'Enter a number.');
}

/** Shares are stored in hundredths of a percent. */
function readShare(text: string, path: readonly (string | number)[]): number {
  const share = Math.round(readNumber(text, path) * 100);
  if (share >= 0 && share <= 10_000) return share;
  throw new InputError(path, 'Enter a percentage from 0 to 100.');
}

/** A time as the date fields keep it, in the time zone of the browser. */
export function timeText(ms: number | undefined): string {
  if (ms === undefined) return '';
  const date = new Date(ms);
  return new Date(ms - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 19);
}
export function readTime(text: string, path: readonly (string | number)[]): number | undefined {
  if (!text) return undefined;
  const ms = new Date(text).getTime();
  if (Number.isNaN(ms)) throw new InputError(path, 'Enter a date and a time.');
  return ms;
}
function readWindow(form: { start: string; end: string }, path: readonly (string | number)[]) {
  const startMs = readTime(form.start, [...path, 'start']);
  const endMs = readTime(form.end, [...path, 'end']);
  if (startMs === undefined && endMs === undefined) return {};
  if (startMs !== undefined && endMs !== undefined && startMs >= endMs)
    throw new InputError([...path, 'end'], 'The end must be after the start.');
  return {
    window: {
      ...(startMs === undefined ? {} : { startMs }),
      ...(endMs === undefined ? {} : { endMs }),
    },
  };
}

/** Attributes every context has. */
const builtins: Attributes = {
  subjectId: 'string',
  anonymousId: 'string',
  tenantId: 'string',
  environment: 'string',
  channel: 'string',
  capabilities: 'string[]',
};
const typeOf = (attributes: Attributes, name: string) =>
  Object.hasOwn(builtins, name) ? builtins[name] : attributes[name];

function readComparison(
  form: ComparisonForm,
  attributes: Attributes,
  path: readonly (string | number)[],
): Condition {
  const { attribute, op, value, values } = form;
  if (attribute === segmentChoice) {
    if (!value) throw new InputError([...path, 'value'], 'Choose a segment.');
    return form.negate ? { not: { segment: value } } : { segment: value };
  }
  const type = typeOf(attributes, attribute);
  if (!type) throw new InputError([...path, 'attribute'], 'Choose an attribute.');
  const at = [...path, op === 'in' ? 'values' : 'value'];
  const scalar = (text: string) =>
    type === 'number' ? readNumber(text, at) : type === 'boolean' ? text === 'true' : text;
  if (op === 'in' && !values.length) throw new InputError(at, 'Enter at least one value.');
  if (op !== 'exists' && op !== 'in' && !value) throw new InputError(at, 'Enter a value.');
  const leaf = {
    attribute,
    op,
    ...(op === 'exists' ? {} : { value: op === 'in' ? values.map(scalar) : scalar(value) }),
  } as Leaf;
  return form.negate ? { not: leaf } : leaf;
}

export const always = (): ConditionForm => ({ mode: 'all', items: [], json: '' });

/** @throws {@link InputError} */
export function readCondition(
  form: ConditionForm,
  attributes: Attributes,
  path: readonly (string | number)[],
): Condition | undefined {
  if (form.mode === 'json') return readJson(form.json, [...path, 'json']) as Condition;
  const list = form.items.map((item, i) => readComparison(item, attributes, [...path, 'items', i]));
  if (list.length < 2) return list[0];
  return form.mode === 'any' ? { any: list } : { all: list };
}

export function conditionForm(
  condition: Condition | undefined,
  attributes: Attributes,
): ConditionForm {
  if (!condition) return always();
  const mode = 'any' in condition ? 'any' : 'all';
  const list =
    'any' in condition ? condition.any : 'all' in condition ? condition.all : [condition];
  const form: ConditionForm = {
    mode,
    items: list.map((item) => {
      const inner = 'not' in item ? item.not : item;
      const negate = 'not' in item ? 'not' : '';
      if ('segment' in inner)
        return { attribute: segmentChoice, op: 'eq', value: inner.segment, values: [], negate };
      const leaf = inner as Partial<Leaf>;
      return {
        attribute: leaf.attribute ?? '',
        op: leaf.op ?? '',
        value: Array.isArray(leaf.value) ? '' : String(leaf.value ?? ''),
        values: Array.isArray(leaf.value) ? leaf.value.map(String) : [],
        negate,
      };
    }),
    json: '',
  };
  try {
    if (same(readCondition(form, attributes, []), condition)) return form;
  } catch {
    // Shown as JSON, like every other condition the form cannot give back.
  }
  return { mode: 'json', items: [], json: JSON.stringify(condition, null, 2) };
}

const overrideId = /^override-\d+$/;
/** A rule at the top of a feature that gives a value to people it names. */
export interface Override {
  readonly id: string;
  readonly if: {
    readonly attribute: 'subjectId' | 'anonymousId';
    readonly op: 'in';
    readonly value: readonly string[];
  };
  readonly value: Json;
}
function isOverride(rule: Rule): rule is Rule & Override {
  const { id, if: condition, value, window } = rule;
  return (
    overrideId.test(id) &&
    value !== undefined &&
    window === undefined &&
    condition !== undefined &&
    'attribute' in condition &&
    condition.op === 'in' &&
    ['subjectId', 'anonymousId'].includes(condition.attribute)
  );
}
const rulesOf = (policy: ControlPolicy | undefined) => (policy as Policy)?.ruleAssignments ?? [];

export const overridesIn = (policy: ControlPolicy | undefined): Override[] =>
  rulesOf(policy).filter(isOverride);

/** A policy that gives somebody a value, or none of their own without one. */
export function withOverride(
  policy: ControlPolicy | undefined,
  attribute: Override['if']['attribute'],
  person: string,
  value: Json | undefined,
): ControlPolicy {
  const all = rulesOf(policy);
  let done = value === undefined;
  const overrides = all.filter(isOverride).flatMap((rule): Override[] => {
    if (rule.if.attribute !== attribute) return [rule];
    const people = rule.if.value.filter((one) => one !== person);
    // An engine accepts 1,000 values in one condition.
    if (!done && same(rule.value, value) && people.length < 1_000) {
      done = true;
      people.push(person);
    }
    return people.length ? [{ ...rule, if: { ...rule.if, value: people } }] : [];
  });
  if (!done) {
    let n = 1;
    while (all.some(({ id }) => id === `override-${n}`)) n++;
    const id = `override-${n}`;
    overrides.push({ id, if: { attribute, op: 'in', value: [person] }, value: value as Json });
  }
  const { ruleAssignments: _, ...rest } = (policy ?? {}) as Policy;
  const rules = [...overrides, ...all.filter((rule) => !isOverride(rule))];
  return { ...rest, ...(rules.length ? { ruleAssignments: rules } : {}) } as ControlPolicy;
}

const percent = (bps: number | undefined) => (bps === undefined ? '' : String(bps / 100));

/** A value that differs from the default, for something new. */
export function otherValue(definition: FeatureDefinition): string {
  if (definition.kind === 'boolean') return String(!definition.default);
  if (definition.kind === 'variant')
    return definition.variants.find((name) => name !== definition.default) ?? definition.default;
  return valueText(definition, definition.default);
}

export function newRule(definition: FeatureDefinition, taken: readonly string[]): RuleForm {
  let n = 1;
  while (taken.includes(`rule-${n}`)) n++;
  return {
    id: `rule-${n}`,
    when: always(),
    how: 'share',
    value: otherValue(definition),
    percent: '10',
    parts: [],
    identity: 'subjectId',
    key: '',
    salt: '',
    holdoutKey: '',
    holdoutPercent: '',
    start: '',
    end: '',
  };
}

function ruleForm(rule: Rule, definition: FeatureDefinition, attributes: Attributes): RuleForm {
  const { rollout } = rule;
  const allocations = rollout?.allocations;
  return {
    id: rule.id,
    when: conditionForm(rule.if, attributes),
    how: allocations ? 'split' : rollout ? 'share' : 'value',
    value: valueText(definition, rollout ? rollout.value : rule.value),
    percent: percent(rollout?.percentageBps),
    parts: (allocations ?? []).map(({ value, weightBps }) => ({
      value: valueText(definition, value),
      percent: percent(weightBps),
    })),
    identity: rollout?.identity ?? 'subjectId',
    key: rollout?.key ?? '',
    salt: rollout?.salt ?? '',
    holdoutKey: rollout?.holdout?.key ?? '',
    holdoutPercent: percent(rollout?.holdout?.percentageBps),
    start: timeText(rule.window?.startMs),
    end: timeText(rule.window?.endMs),
  };
}

function readRule(
  form: RuleForm,
  feature: string,
  definition: FeatureDefinition,
  attributes: Attributes,
  path: readonly (string | number)[],
): Rule {
  if (!form.id.trim()) throw new InputError([...path, 'id'], 'Enter a name.');
  const condition = readCondition(form.when, attributes, [...path, 'when']);
  const common = {
    id: form.id,
    ...(condition ? { if: condition } : {}),
    ...readWindow(form, path),
  };
  const value = (text: string, at: readonly (string | number)[]) =>
    readValue(definition, text, at) as Json;
  if (form.how === 'value') return { ...common, value: value(form.value, [...path, 'value']) };
  const holdout = form.holdoutKey.trim();
  const parts = form.parts.map((part, i) => ({
    value: value(part.value, [...path, 'parts', i, 'value']),
    weightBps: readShare(part.percent, [...path, 'parts', i, 'percent']),
  }));
  if (form.how === 'split') {
    if (!parts.length) throw new InputError([...path, 'how'], 'Add at least one value.');
    if (parts.reduce((sum, part) => sum + part.weightBps, 0) > 10_000)
      throw new InputError([...path, 'how'], 'The shares add up to more than 100%.');
  }
  return {
    ...common,
    rollout: {
      // Each rule needs its own name, or the same people are chosen by all of them.
      key: form.key.trim() || `${feature}.${form.id}`,
      identity: form.identity as 'subjectId',
      ...(form.salt ? { salt: form.salt } : {}),
      ...(form.how === 'split'
        ? { allocations: parts }
        : {
            percentageBps: readShare(form.percent, [...path, 'percent']),
            value: value(form.value, [...path, 'value']),
          }),
      ...(holdout
        ? {
            holdout: {
              key: holdout,
              percentageBps: readShare(form.holdoutPercent, [...path, 'holdoutPercent']),
            },
          }
        : {}),
    },
  };
}

/** A form for a policy, or undefined for one that the form would not give back unchanged. */
export function policyForm(
  feature: string,
  policy: ControlPolicy,
  definition: FeatureDefinition,
  attributes: Attributes,
): PolicyForm | undefined {
  const known = policy as Policy;
  const everyone = known.deny
    ? 'deny'
    : known.enforce !== undefined
      ? 'enforce'
      : known.assign !== undefined
        ? 'assign'
        : 'rules';
  const value = known.enforce ?? known.assign;
  const form: PolicyForm = {
    everyone,
    value: value === undefined ? otherValue(definition) : valueText(definition, value),
    rules: (known.ruleAssignments ?? []).map((rule) => ruleForm(rule, definition, attributes)),
    eligibility: conditionForm(known.eligibility, attributes),
    entitlement: conditionForm(known.entitlement, attributes),
    start: timeText(known.window?.startMs),
    end: timeText(known.window?.endMs),
    lifecycle: known.lifecycle ?? '',
  };
  try {
    return same(readPolicy(feature, form, definition, attributes), policy) ? form : undefined;
  } catch {
    return undefined;
  }
}

/** @throws {@link InputError} for the first input that is wrong. */
export function readPolicy(
  feature: string,
  form: PolicyForm,
  definition: FeatureDefinition,
  attributes: Attributes,
): ControlPolicy {
  const rules = form.rules.map((rule, i) =>
    readRule(rule, feature, definition, attributes, ['rules', i]),
  );
  rules.forEach(({ id }, i) => {
    if (rules.findIndex((rule) => rule.id === id) < i)
      throw new InputError(['rules', i, 'id'], 'Another rule has this name.');
  });
  const eligibility = readCondition(form.eligibility, attributes, ['eligibility']);
  const entitlement = readCondition(form.entitlement, attributes, ['entitlement']);
  return {
    ...(form.everyone === 'deny' ? { deny: true } : {}),
    ...(form.everyone === 'assign' || form.everyone === 'enforce'
      ? { [form.everyone]: readValue(definition, form.value, ['value']) }
      : {}),
    ...(rules.length ? { ruleAssignments: rules } : {}),
    ...(eligibility ? { eligibility } : {}),
    ...(entitlement ? { entitlement } : {}),
    ...readWindow(form, []),
    ...(form.lifecycle ? { lifecycle: form.lifecycle } : {}),
  } as ControlPolicy;
}

export const operators: Readonly<Record<string, string>> = {
  eq: 'is',
  ne: 'is not',
  in: 'is one of',
  contains: 'contains',
  gt: 'is more than',
  gte: 'is at least',
  lt: 'is less than',
  lte: 'is at most',
  exists: 'is known',
};
/** Comparisons that make sense for an attribute. */
export function operatorsFor(attributes: Attributes, name: string): string[] {
  const type = typeOf(attributes, name);
  if (type === 'string[]') return ['contains', 'exists'];
  if (type === 'boolean') return ['eq', 'exists'];
  if (type === 'number') return ['eq', 'ne', 'in', 'gt', 'gte', 'lt', 'lte', 'exists'];
  return ['eq', 'ne', 'in', 'exists'];
}
export const attributeNames: Readonly<Record<string, string>> = {
  subjectId: 'user',
  anonymousId: 'visitor',
  tenantId: 'tenant',
  environment: 'environment',
  channel: 'channel',
  capabilities: 'capabilities',
};
export const attributesOf = (attributes: Attributes) => [
  ...Object.keys(attributes),
  ...Object.keys(builtins),
];

export const time = (ms: number) =>
  new Date(ms).toLocaleString(undefined, {
    dateStyle: 'medium',
    // Only as exact as needed, but never less.
    timeStyle: ms % 60_000 ? 'medium' : 'short',
  });

export function say(value: unknown): string {
  if (typeof value === 'boolean') return value ? 'on' : 'off';
  return typeof value === 'string' ? `“${value}”` : JSON.stringify(value);
}

export function sayCondition(condition: Condition, nested = false): string {
  if ('not' in condition) return `not (${sayCondition(condition.not)})`;
  if ('segment' in condition) return `in segment “${condition.segment}”`;
  if ('attribute' in condition) {
    const { attribute, op, value } = condition;
    const literal =
      typeof value === 'boolean'
        ? String(value)
        : Array.isArray(value)
          ? value.map(say).join(', ')
          : say(value);
    const name = attributeNames[attribute] ?? attribute;
    return `${name} ${operators[op]}${op === 'exists' ? '' : ` ${literal}`}`;
  }
  const [list, word] = 'all' in condition ? [condition.all, ' and '] : [condition.any, ' or '];
  const text = list.map((item) => sayCondition(item, true)).join(word);
  return nested ? `(${text})` : text;
}

const sayWindow = ({ startMs, endMs }: { startMs?: number; endMs?: number }) =>
  [
    ...(startMs === undefined ? [] : [`from ${time(startMs)}`]),
    ...(endMs === undefined ? [] : [`until ${time(endMs)}`]),
  ].join(' ');

const identities: Readonly<Record<string, string>> = {
  subjectId: 'users',
  anonymousId: 'visitors',
  tenantId: 'tenants',
};

/** Who a rule is for, what they get, and what else decides it. */
function partsOf({ if: condition, window, value, rollout }: Rule) {
  const when = [
    ...(condition ? [`if ${sayCondition(condition)}`] : []),
    ...(window ? [sayWindow(window)] : []),
  ].join(', ');
  const who = identities[rollout?.identity ?? ''] ?? 'users';
  const outcome = !rollout
    ? say(value)
    : rollout.allocations
      ? rollout.allocations
          .map((part) => `${part.weightBps / 100}% of ${who}: ${say(part.value)}`)
          .join(', ')
      : `${(rollout.percentageBps ?? 0) / 100}% of ${who}: ${say(rollout.value)}`;
  const extra = [
    ...(rollout ? [`assignment “${rollout.key}”`] : []),
    ...(rollout?.salt ? [`salt “${rollout.salt}”`] : []),
    ...(rollout?.holdout
      ? [`${rollout.holdout.percentageBps / 100}% held out by “${rollout.holdout.key}”`]
      : []),
  ];
  return { when, outcome, extra };
}
function sayRule(rule: Rule): string {
  const { when, outcome, extra } = partsOf(rule);
  return `Rule “${rule.id}”: ${when ? `${when}: ` : ''}${outcome}${extra.length ? ` (${extra.join(', ')})` : ''}`;
}

/** A rule of a form in one sentence, also while somebody still writes it. */
export function ruleInWords(
  form: RuleForm,
  feature: string,
  definition: FeatureDefinition,
  attributes: Attributes,
): string {
  try {
    const { when, outcome } = partsOf(readRule(form, feature, definition, attributes, []));
    return when ? `${when[0]?.toUpperCase()}${when.slice(1)}: ${outcome}` : `Everyone: ${outcome}`;
  } catch (error) {
    if (error instanceof InputError) return `Not complete. ${error.message}`;
    throw error;
  }
}

/** A policy in sentences, one for each part, so that two policies can be compared by line. */
export function describe(policy: ControlPolicy | undefined): string[] {
  const { deny, enforce, assign, ruleAssignments, eligibility, entitlement, window, lifecycle } =
    (policy ?? {}) as Policy;
  const lines = [
    ...(deny ? ['Denied to this tenant'] : []),
    ...(enforce === undefined ? [] : [`Everyone gets ${say(enforce)}, whatever tenants choose`]),
    ...(assign === undefined ? [] : [`Everyone gets ${say(assign)}`]),
    ...(ruleAssignments ?? []).map((rule, i) => `${i + 1}. ${sayRule(rule)}`),
    ...(eligibility ? [`Only available if ${sayCondition(eligibility)}`] : []),
    ...(entitlement ? [`Needs an entitlement: ${sayCondition(entitlement)}`] : []),
    ...(window ? [`Only available ${sayWindow(window)}`] : []),
    ...(lifecycle ? [`Stage: ${lifecycle}`] : []),
  ];
  return lines.length ? lines : ['No rules, so the default applies'];
}

export interface Summary {
  readonly text: string;
  /** Share of people who get something else than the default, if one number tells it. */
  readonly share?: number;
  readonly off?: boolean;
}
export function summarize(
  definition: FeatureDefinition,
  policy: ControlPolicy | undefined,
  kill: { readonly untilMs?: number } | undefined,
  now: number,
): Summary {
  const { deny, enforce, assign, window, ruleAssignments: rules = [] } = (policy ?? {}) as Policy;
  if (kill && (kill.untilMs === undefined || kill.untilMs > now))
    return { text: 'Switched off', off: true };
  if (deny) return { text: 'Denied', off: true };
  const { startMs = 0, endMs = Number.POSITIVE_INFINITY } = window ?? {};
  if (now < startMs) return { text: `Off until ${time(startMs)}`, share: 0 };
  if (now >= endMs) return { text: 'Its time is over', share: 0 };
  const isOn = (value: unknown) => (definition.kind === 'boolean' && value === false ? 0 : 100);
  const fixed = enforce ?? assign;
  if (fixed !== undefined) return { text: `Everyone: ${say(fixed)}`, share: isOn(fixed) };
  const [first] = rules;
  if (!first)
    return { text: `Default: ${say(definition.default)}`, share: isOn(definition.default) };
  const { percentageBps } = first.rollout ?? {};
  if (rules.length === 1 && !first.if && !first.window && percentageBps !== undefined)
    return {
      text: `${percentageBps / 100}%: ${say(first.rollout?.value)}`,
      share: percentageBps / 100,
    };
  return { text: rules.length === 1 ? '1 rule' : `${rules.length} rules`, share: 50 };
}

/** Whether rules make sure that nobody has a value, so that what needs it is there for nobody. */
export function neverIs(
  definition: FeatureDefinition,
  policy: ControlPolicy | undefined,
  kill: { readonly untilMs?: number } | undefined,
  value: unknown,
  now: number,
): boolean {
  const { deny, enforce, assign, ruleAssignments = [] } = (policy ?? {}) as Policy;
  if (deny || (kill && (kill.untilMs === undefined || kill.untilMs > now))) return true;
  const fixed = enforce ?? assign;
  if (fixed !== undefined) return fixed !== value;
  const { authority } = definition;
  // These people decide it for themselves.
  if (authority?.user || authority?.tenant === 'assign') return false;
  return ruleAssignments.length === 0 && definition.default !== value;
}

/** Names of the segments that a policy or a condition uses itself. */
export function segmentsIn(part: unknown): string[] {
  if (typeof part !== 'object' || part === null) return [];
  const { segment } = part as { segment?: unknown };
  if (typeof segment === 'string') return [segment];
  // A value of a JSON feature can look like a condition.
  const { value: _, enforce: __, assign: ___, ...rest } = part as Readonly<Record<string, unknown>>;
  return [...new Set(Object.values(rest).flatMap(segmentsIn))];
}

/** Whether a segment is a list, or uses one. */
export function hasList(segments: Segments, name: string): boolean {
  const seen = [name];
  for (const one of seen) {
    const segment = own(segments, one);
    if (segment && !('if' in segment)) return true;
    seen.push(...segmentsIn(segment).filter((used) => !seen.includes(used)));
  }
  return false;
}

export const identityNames: Readonly<Record<string, string>> = {
  subjectId: 'Users, by subjectId',
  anonymousId: 'Visitors, by anonymousId',
  tenantId: 'Tenants, by tenantId',
};
/** A segment in sentences, to compare two by line. */
export const describeSegment = (segment: Segment | undefined): string[] =>
  segment
    ? [
        ...(segment.description ? [segment.description] : []),
        'if' in segment
          ? `Everybody for whom: ${sayCondition(segment.if)}`
          : `A list. ${identityNames[segment.identity]}`,
        // Written in the segment itself, and not kept apart as those of a list from a file are.
        ...('members' in segment ? [`${segment.members.length.toLocaleString()} ids`] : []),
      ]
    : ['Nothing'];

/** Names of the attributes that a policy or a condition depends on. */
export function attributesIn(part: unknown): string[] {
  if (typeof part !== 'object' || part === null) return [];
  const { attribute } = part as { attribute?: unknown };
  if (typeof attribute === 'string') return [attribute];
  return [...new Set(Object.values(part).flatMap(attributesIn))];
}
