import type { Check, JsonValue } from './json.js';
import { isObject, join, limits } from './json.js';

/** Type of a context attribute that rules may refer to. */
export type AttributeType = 'string' | 'number' | 'boolean' | 'string[]';

/** Comparison of one context attribute with a literal. */
export interface AttributeCondition {
  /** Name of a built-in context field or a declared attribute. */
  readonly attribute: string;
  /** `contains` tests a list attribute; `in` tests membership of a scalar in the literal list. */
  readonly op: 'eq' | 'ne' | 'in' | 'contains' | 'gt' | 'gte' | 'lt' | 'lte' | 'exists';
  /** Literal to compare with. Omitted for `exists`. */
  readonly value?: string | number | boolean | readonly (string | number)[];
}

/** Holds when every nested condition holds. */
export interface AllCondition {
  /** Nested conditions; at least one. */
  readonly all: readonly Condition[];
}

/** Holds when at least one nested condition holds. */
export interface AnyCondition {
  /** Nested conditions; at least one. */
  readonly any: readonly Condition[];
}

/** Holds when the nested condition is known not to hold. */
export interface NotCondition {
  /** Negated condition. */
  readonly not: Condition;
}

/** Declarative targeting condition. A comparison with a missing attribute is unknown, not false. */
export type Condition = AttributeCondition | AllCondition | AnyCondition | NotCondition;

/** Context fields available to every condition without a declaration. */
export const builtinAttributes: Readonly<Record<string, AttributeType>> = Object.freeze({
  subjectId: 'string',
  anonymousId: 'string',
  tenantId: 'string',
  environment: 'string',
  channel: 'string',
  capabilities: 'string[]',
});

const operators = new Set(['eq', 'ne', 'in', 'contains', 'gt', 'gte', 'lt', 'lte', 'exists']);

export function checkCondition(
  input: JsonValue,
  path: string,
  attributes: ReadonlyMap<string, AttributeType>,
  check: Check,
  depth = 1,
  count = { nodes: 0 },
) {
  if (!isObject(input)) return check.report(path, 'type');
  if (++count.nodes > limits.conditions) return check.report(path, 'limit');
  if (depth > limits.conditionDepth) return check.report(path, 'limit');
  const names = Object.keys(input);
  for (const group of ['all', 'any']) {
    if (!(group in input)) continue;
    const items = input[group];
    if (names.length !== 1) check.report(path, 'unknown-field');
    if (!Array.isArray(items) || items.length === 0) return check.report(join(path, group), 'type');
    items.forEach((item: JsonValue, i) => {
      checkCondition(item, join(join(path, group), i), attributes, check, depth + 1, count);
    });
    return;
  }
  if ('not' in input) {
    if (names.length !== 1) check.report(path, 'unknown-field');
    return checkCondition(input.not, join(path, 'not'), attributes, check, depth + 1, count);
  }
  for (const name of names)
    if (name !== 'attribute' && name !== 'op' && name !== 'value')
      check.report(join(path, name), 'unknown-field');
  const { attribute, op, value } = input;
  const type = typeof attribute === 'string' ? attributes.get(attribute) : undefined;
  if (!type) return check.report(join(path, 'attribute'), 'unknown-attribute');
  if (typeof op !== 'string' || !operators.has(op))
    return check.report(join(path, 'op'), 'invalid-value');
  let valid: boolean;
  if (op === 'exists') valid = value === undefined;
  else if (op === 'contains') valid = type === 'string[]' && typeof value === 'string';
  else if (op === 'in')
    valid =
      type !== 'string[]' &&
      type !== 'boolean' &&
      Array.isArray(value) &&
      value.length > 0 &&
      value.every((item: JsonValue) => typeof item === type);
  else if (op === 'eq' || op === 'ne') valid = type !== 'string[]' && typeof value === type;
  else valid = type === 'number' && typeof value === 'number';
  if (!valid) check.report(join(path, 'value'), 'type');
}

/** Three-valued result: `undefined` means a needed attribute is missing or has another type. */
export type Truth = boolean | undefined;

/** Evaluate a validated condition. `read` returns the attribute, or undefined when absent. */
export function holds(
  condition: Condition,
  read: (attribute: string) => JsonValue | undefined,
): Truth {
  if ('all' in condition) {
    let result: Truth = true;
    for (const item of condition.all) {
      const truth = holds(item, read);
      if (truth === false) return false;
      if (truth === undefined) result = undefined;
    }
    return result;
  }
  if ('any' in condition) {
    let result: Truth = false;
    for (const item of condition.any) {
      const truth = holds(item, read);
      if (truth === true) return true;
      if (truth === undefined) result = undefined;
    }
    return result;
  }
  if ('not' in condition) {
    const truth = holds(condition.not, read);
    return truth === undefined ? undefined : !truth;
  }
  const actual = read(condition.attribute);
  const expected = condition.value;
  if (condition.op === 'exists') return actual !== undefined;
  if (condition.op === 'contains')
    return Array.isArray(actual) && actual.every((item: JsonValue) => typeof item === 'string')
      ? actual.includes(expected as string)
      : undefined;
  if (condition.op === 'in') {
    const list = expected as readonly (string | number)[];
    return typeof actual === typeof list[0] ? list.includes(actual as string) : undefined;
  }
  if (typeof actual !== typeof expected) return undefined;
  if (condition.op === 'eq') return actual === expected;
  if (condition.op === 'ne') return actual !== expected;
  const [left, right] = [actual as number, expected as number];
  if (condition.op === 'gt') return left > right;
  if (condition.op === 'gte') return left >= right;
  return condition.op === 'lt' ? left < right : left <= right;
}
