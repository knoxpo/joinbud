/** A portable JSON value. Every value the engine stores or returns has this shape. */
export type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

/** Why one part of a definition, configuration or context was rejected. */
export interface Issue {
  /** Location of the problem, such as `features.app.home.default`. Empty for the root. */
  readonly path: string;
  /** Stable machine-readable cause. */
  readonly code: IssueCode;
}

/** Stable causes of a rejected input. */
export type IssueCode =
  | 'type'
  | 'missing-field'
  | 'unknown-field'
  | 'unsupported-version'
  | 'limit'
  | 'range'
  | 'unsafe-json'
  | 'duplicate-key'
  | 'invalid-key'
  | 'invalid-value'
  | 'unsafe-default'
  | 'unknown-feature'
  | 'unknown-attribute'
  | 'unknown-segment'
  | 'duplicate-id'
  | 'authority'
  | 'ambiguous'
  | 'cycle';

/** Published limits. They bound the work an untrusted payload can cause. */
export const limits = Object.freeze({
  /** Features in one manifest. */
  features: 10_000,
  /** Ordered rules on one feature. */
  rules: 100,
  /** Conditions in one condition tree. */
  conditions: 256,
  /** Nesting of one condition tree. */
  conditionDepth: 8,
  /** Entries in any array, unless a smaller limit applies. */
  items: 1_000,
  /** UTF-8 bytes in one string. */
  stringBytes: 4_096,
  /** Nesting of a structured value. */
  valueDepth: 16,
  /** Longest chain of prerequisites. */
  dependencyDepth: 256,
  /** Values in one manifest, configuration or context, counting nested ones. */
  nodes: 2_000_000,
  /** UTF-8 bytes in one configuration document given as text. */
  documentBytes: 16 * 1024 * 1024,
});

export const unsafeKeys = new Set(['__proto__', 'constructor', 'prototype']);

/** UTF-8 length of well-formed text. */
export function utf8Length(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    if (unit < 0x80) bytes += 1;
    else if (unit < 0x800) bytes += 2;
    // Each half of a surrogate pair accounts for two of its four bytes.
    else bytes += unit >= 0xd800 && unit <= 0xdfff ? 2 : 3;
  }
  return bytes;
}

/** Whether text exceeds the limit. Tests the cheap lower bound first, so huge text is not scanned. */
const tooLong = (text: string) =>
  text.length > limits.stringBytes || utf8Length(text) > limits.stringBytes;

/** Whether text contains half of a surrogate pair, which UTF-8 cannot represent. */
export const malformed = (text: string): boolean => /\p{Surrogate}/u.test(text);

/** Collects problems. Keeps the first hundred, but counts all of them. */
export class Check {
  readonly issues: Issue[] = [];
  count = 0;
  nodes = 0;
  /** Entries that a list may have, where that is not the usual number. */
  items?: (path: string, depth: number) => number | undefined;
  report(path: string, code: IssueCode): void {
    if (this.count++ < 100) this.issues.push({ path, code });
  }
  /** Throw when there is a problem. */
  raise(code: FeaturesErrorCode, message: string): void {
    if (this.count) throw new FeaturesError(code, message, this.issues);
  }
}

export const join = (path: string, key: string | number): string =>
  path ? `${path}.${key}` : String(key);

/**
 * Copy untrusted data into frozen plain JSON. Rejects everything JSON cannot express, so later
 * code can rely on own data properties and never observes caller mutation.
 */
export function copyJson(input: unknown, path: string, check: Check): JsonValue {
  try {
    return copy(input, path, check, 0);
  } catch {
    // Only a proxy can throw here, since accessors are never run.
    check.report(path, 'unsafe-json');
    return null;
  }
}

function copy(input: unknown, path: string, check: Check, depth: number): JsonValue {
  if (++check.nodes > limits.nodes) {
    if (check.nodes === limits.nodes + 1) check.report(path, 'limit');
    return null;
  }
  if (input === null || typeof input === 'boolean') return input;
  if (typeof input === 'string') {
    if (tooLong(input)) check.report(path, 'limit');
    else if (malformed(input)) check.report(path, 'unsafe-json');
    return input;
  }
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) check.report(path, 'unsafe-json');
    return input === 0 ? 0 : input;
  }
  if (typeof input !== 'object') {
    check.report(path, 'unsafe-json');
    return null;
  }
  // One schema level takes two levels of document, below a few that lead to it.
  if (depth > limits.valueDepth * 2 + 4) {
    check.report(path, 'limit');
    return null;
  }
  const list = Array.isArray(input);
  const prototype = Object.getPrototypeOf(input);
  // Plain objects from another realm have a different Object.prototype with a null parent.
  if (!list && prototype !== null && Object.getPrototypeOf(prototype) !== null) {
    check.report(path, 'unsafe-json');
    return null;
  }
  if (list && input.length > (check.items?.(path, depth) ?? limits.items)) {
    check.report(path, 'limit');
    return null;
  }
  const names = Reflect.ownKeys(input);
  if (!list && names.length > limits.features) {
    check.report(path, 'limit');
    return null;
  }
  // A dense array without extra properties has its indexes in order, then `length`.
  if (list && (names.length !== input.length + 1 || names.pop() !== 'length')) {
    check.report(path, 'unsafe-json');
    return null;
  }
  const result: Record<string, JsonValue> = {};
  for (const name of names) {
    const property = Object.getOwnPropertyDescriptor(input, name);
    if (
      typeof name === 'symbol' ||
      !property ||
      !('value' in property) ||
      unsafeKeys.has(name) ||
      (!tooLong(name) && malformed(name))
    ) {
      check.report(path, 'unsafe-json');
      continue;
    }
    if (tooLong(name)) {
      check.report(path, 'limit');
      continue;
    }
    // An absent optional field written as `undefined` in TypeScript means absent.
    if (property.value === undefined && !list) continue;
    result[name] = copy(property.value, join(path, name), check, depth + 1);
  }
  return Object.freeze(list ? Object.values(result) : result);
}

export interface JsonObject {
  readonly [key: string]: JsonValue;
}

export const isObject = (value: JsonValue | undefined): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Read an own field. Feature and attribute names may collide with Object.prototype members. */
export const own = <T>(
  record: { readonly [key: string]: T } | undefined,
  key: string,
): T | undefined => (record !== undefined && Object.hasOwn(record, key) ? record[key] : undefined);

/** Structural equality of JSON values. Object field order does not matter; 0 equals -0. */
export function jsonEqual(a: JsonValue, b: JsonValue): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b))
    return a.length === b.length && a.every((item: JsonValue, i) => jsonEqual(item, b[i]));
  if (!isObject(a) || !isObject(b)) return false;
  const names = Object.keys(a);
  return (
    names.length === Object.keys(b).length &&
    names.every((name) => Object.hasOwn(b, name) && jsonEqual(a[name], b[name]))
  );
}

/** Stable causes of a {@link FeaturesError}. */
export type FeaturesErrorCode =
  | 'invalid-definitions'
  | 'invalid-config'
  | 'invalid-context'
  | 'invalid-options'
  | 'overrides-forbidden'
  | 'unknown-feature'
  | 'wrong-kind'
  | 'load-failed'
  | 'superseded'
  | 'invalid-projection'
  | 'disposed';

/** Failure raised for a programming or validation error. */
export class FeaturesError extends Error {
  /** Stable machine-readable cause. */
  readonly code: FeaturesErrorCode;
  /** Every problem found, when the cause is an invalid input. */
  readonly issues: readonly Issue[];
  /**
   * Create an error with a stable code.
   * @param code - Machine-readable cause.
   * @param message - Human-readable explanation.
   * @param issues - Problems found in the input.
   */
  constructor(code: FeaturesErrorCode, message: string, issues: readonly Issue[] = []) {
    super(issues.length ? `${message}: ${issues[0].path || 'root'} (${issues[0].code})` : message);
    this.name = 'FeaturesError';
    this.code = code;
    this.issues = issues;
  }
}
