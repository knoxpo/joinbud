import {
  type AttributeType,
  builtinAttributes,
  type Condition,
  checkCondition,
} from './conditions.js';
import {
  Check,
  copyJson,
  isObject,
  type JsonObject,
  type JsonValue,
  join,
  limits,
  own,
  utf8Length,
} from './json.js';

/** Portable description of a typed value. */
export type ValueSchema = BooleanSchema | StringSchema | NumberSchema | ArraySchema | ObjectSchema;

/** Accepts true and false. */
export interface BooleanSchema {
  /** Discriminator. */
  readonly type: 'boolean';
}

/** Accepts text. */
export interface StringSchema {
  /** Discriminator. */
  readonly type: 'string';
  /** Accepted values, when the set is closed. */
  readonly enum?: readonly string[];
  /** Longest accepted value in UTF-8 bytes. */
  readonly maxBytes?: number;
}

/** Accepts finite numbers. */
export interface NumberSchema {
  /** Discriminator. */
  readonly type: 'number';
  /** Smallest accepted value. */
  readonly min?: number;
  /** Largest accepted value. */
  readonly max?: number;
  /** Accept only integers. */
  readonly integer?: boolean;
}

/** Accepts lists. */
export interface ArraySchema {
  /** Discriminator. */
  readonly type: 'array';
  /** Schema of every item. */
  readonly items: ValueSchema;
  /** Largest accepted length. */
  readonly maxItems?: number;
}

/** Accepts objects with exactly the listed fields. */
export interface ObjectSchema {
  /** Discriminator. */
  readonly type: 'object';
  /** Accepted fields. Any other field is rejected. */
  readonly properties: { readonly [name: string]: ValueSchema };
  /** Fields that may be absent. */
  readonly optional?: readonly string[];
}

/**
 * TypeScript type described by a {@link ValueSchema}.
 * @typeParam S - Schema type.
 */
export type SchemaValue<S> = S extends { readonly type: 'boolean' }
  ? boolean
  : S extends { readonly type: 'number' }
    ? number
    : S extends { readonly type: 'string' }
      ? S extends { readonly enum: readonly (infer E)[] }
        ? E
        : string
      : S extends { readonly type: 'array'; readonly items: infer I }
        ? readonly SchemaValue<I>[]
        : S extends { readonly type: 'object'; readonly properties: infer P }
          ? S extends { readonly optional: readonly (infer O)[] }
            ? { readonly [K in Exclude<keyof P, O>]: SchemaValue<P[K]> } & {
                readonly [K in Extract<keyof P, O>]?: SchemaValue<P[K]>;
              }
            : { readonly [K in keyof P]: SchemaValue<P[K]> }
          : JsonValue;

/** Why a feature exists. Purposes may overlap and never change evaluation. */
export type Purpose =
  | 'developer'
  | 'operational'
  | 'release'
  | 'experiment'
  | 'entitlement'
  | 'labs'
  | 'infrastructure'
  | 'migration'
  | 'product';

/** Stage of a feature's life. Descriptive only: it never changes evaluation. */
export type Lifecycle =
  | 'draft'
  | 'internal'
  | 'alpha'
  | 'beta'
  | 'preview'
  | 'ga'
  | 'deprecated'
  | 'retired'
  | 'archived';

/** Who, besides project policy and the definition itself, may influence a feature. */
export interface Authority {
  /** `restrict` lets a tenant deny the feature; `assign` also lets it choose a value. */
  readonly tenant?: 'restrict' | 'assign';
  /** Lets an eligible user store a preference. */
  readonly user?: 'eligible-preference';
  /** Lets server policy enforce a value over every other assignment. */
  readonly server?: 'enforce';
}

/** Requirement on another feature's final decision. */
export interface Prerequisite {
  /** Key of the required feature. */
  readonly feature: string;
  /** Value it must have, while being available. */
  readonly equals: string | number | boolean;
}

/** Membership of a mutual exclusion group. */
export interface ExclusionGroup {
  /** Group name. At most one active member of a group stays available. */
  readonly name: string;
  /** Larger wins. Unique within the group. */
  readonly priority: number;
  /** Variants that compete. Required for variant features, absent for Boolean ones. */
  readonly activeVariants?: readonly string[];
}

/** How a feature appears in a Labs screen and what a user may choose. */
export interface LabsDefinition {
  /** Name shown to the user. */
  readonly label: string;
  /** Longer explanation shown to the user. */
  readonly description?: string;
  /** Variant selected by opting in. Required for variant features. */
  readonly optInVariant?: string;
  /** Variant selected by opting out. Required for variant features. */
  readonly optOutVariant?: string;
  /** Channels whose users may store a preference. Absent means every channel. */
  readonly channels?: readonly string[];
  /** Further condition for storing a preference. */
  readonly eligibility?: Condition;
  /** Link to release notes. */
  readonly releaseNotesUrl?: string;
  /** Link for sending feedback. */
  readonly feedbackUrl?: string;
  /** Set when the feature reached general availability: hides it and ignores preferences. */
  readonly graduated?: boolean;
}

/** Fields shared by every kind of feature. */
export interface FeatureBase {
  /** Why the feature exists. */
  readonly purpose?: readonly Purpose[];
  /** What a client may see. Defaults to `server-only`, which no projection includes. */
  readonly visibility?: 'client-resolved' | 'server-resolved' | 'server-only';
  /** Additional sources that may influence the decision. */
  readonly authority?: Authority;
  /** Labs presentation and preference limits. */
  readonly labs?: LabsDefinition;
  /** Other features this one needs. All must hold. */
  readonly requires?: readonly Prerequisite[];
  /** Mutual exclusion group. */
  readonly group?: ExclusionGroup;
  /** Client capabilities needed by every value of the feature. */
  readonly requiredCapabilities?: readonly string[];
  /**
   * While the project's configuration is missing, or the tenant's for a feature with tenant
   * authority, use `default` or be unavailable.
   */
  readonly bootstrap?: 'default' | 'unavailable';
  /** What to do once the configuration has expired. Defaults to `unavailable`. */
  readonly onExpired?: 'unavailable' | 'last-known-good';
  /** Owning team. */
  readonly owner?: string;
  /** What the feature does. */
  readonly description?: string;
  /** Stage of the feature's life. */
  readonly lifecycle?: Lifecycle;
  /** Free-form labels. */
  readonly tags?: readonly string[];
  /** Links to tickets and documents. */
  readonly links?: readonly string[];
  /** When the owner should reconsider the feature, in Unix milliseconds. */
  readonly reviewAtMs?: number;
}

/** A feature that is on or off. */
export interface BooleanFeature extends FeatureBase {
  /** Discriminator. */
  readonly kind: 'boolean';
  /** Value when nothing else assigns one. */
  readonly default: boolean;
  /** Value reported while unavailable. Always false, so an unavailable feature is never on. */
  readonly safeDefault: false;
}

/** A feature that selects one of several named implementations. */
export interface VariantFeature extends FeatureBase {
  /** Discriminator. */
  readonly kind: 'variant';
  /** Names of the implementations this build knows. */
  readonly variants: readonly string[];
  /** Variant when nothing else assigns one. */
  readonly default: string;
  /** Variant reported while unavailable or incompatible. Must not need capabilities. */
  readonly safeDefault: string;
  /** Facts about individual variants. */
  readonly variantMetadata?: { readonly [variant: string]: VariantMetadata };
}

/** Facts about one variant. */
export interface VariantMetadata {
  /** Marks a variant scheduled for removal. */
  readonly deprecated?: boolean;
  /** Client capabilities this variant needs. */
  readonly requiredCapabilities?: readonly string[];
}

/** A feature that carries text. */
export interface StringFeature extends FeatureBase {
  /** Discriminator. */
  readonly kind: 'string';
  /** Value when nothing else assigns one. */
  readonly default: string;
  /** Value reported while unavailable. */
  readonly safeDefault: string;
  /** Limits on accepted values. */
  readonly schema?: Omit<StringSchema, 'type'>;
}

/** A feature that carries a finite number. */
export interface NumberFeature extends FeatureBase {
  /** Discriminator. */
  readonly kind: 'number';
  /** Value when nothing else assigns one. */
  readonly default: number;
  /** Value reported while unavailable. */
  readonly safeDefault: number;
  /** Limits on accepted values. */
  readonly schema?: Omit<NumberSchema, 'type'>;
}

/** A feature that carries structured configuration. */
export interface JsonFeature extends FeatureBase {
  /** Discriminator. */
  readonly kind: 'json';
  /** Shape of accepted values. */
  readonly schema: ValueSchema;
  /** Value when nothing else assigns one. */
  readonly default: JsonValue;
  /** Value reported while unavailable. */
  readonly safeDefault: JsonValue;
}

/** Code-owned definition of one feature. */
export type FeatureDefinition =
  | BooleanFeature
  | VariantFeature
  | StringFeature
  | NumberFeature
  | JsonFeature;

/** Feature definitions by key. */
export interface FeatureMap {
  /** Definition of the feature with this key. */
  readonly [key: string]: FeatureDefinition;
}

/**
 * Value type of a feature.
 * @typeParam F - Feature definition type.
 */
export type FeatureValue<F> = F extends { readonly kind: 'boolean' }
  ? boolean
  : F extends { readonly kind: 'variant'; readonly variants: readonly (infer V)[] }
    ? V
    : F extends { readonly kind: 'number' }
      ? number
      : F extends { readonly kind: 'string' }
        ? string
        : F extends { readonly kind: 'json'; readonly schema: infer S }
          ? SchemaValue<S>
          : JsonValue;

/**
 * Keys of the features with one kind, or any text when the definitions are only known at run time.
 * @typeParam D - Feature definitions.
 * @typeParam Kind - Kind to select.
 */
export type KeysOfKind<D, Kind extends FeatureDefinition['kind']> = string extends keyof D
  ? string
  : { [K in keyof D]: D[K] extends { readonly kind: Kind } ? K : never }[keyof D] & string;

/**
 * Validated definitions that ship with a build.
 * @typeParam D - Feature definitions.
 */
export interface FeatureManifest<D extends FeatureMap = FeatureMap> {
  /** Version of the portable manifest format. */
  readonly schemaVersion: 1;
  /** Identifies this set of definitions. Configuration must name the same one. */
  readonly id: string;
  /** Context attributes that rules may refer to, besides the built-in ones. */
  readonly attributes: { readonly [name: string]: AttributeType };
  /** Definitions by key. */
  readonly features: D;
}

/** Settings of {@link defineFeatures}. */
export interface DefineOptions {
  /** Manifest identifier. Defaults to `default`. Change it when definitions change. */
  readonly id?: string;
  /** Context attributes that rules may refer to, besides the built-in ones. */
  readonly attributes?: { readonly [name: string]: AttributeType };
}

/**
 * Error type shown at a literal that does not fit. The definition itself keeps its type.
 * @typeParam T - Accepted values.
 */
export interface Mismatch<T> {
  /** What the definition accepts here. */
  readonly expected: T;
}

/**
 * Compile-time checks that literal defaults fit their definition.
 * @typeParam D - Feature definitions.
 */
export type CheckedFeatures<D> = {
  readonly [K in keyof D]: D[K] extends {
    readonly kind: 'variant';
    readonly variants: readonly (infer V)[];
  }
    ? CheckedDefaults<D[K], V>
    : D[K] extends { readonly kind: 'json'; readonly schema: infer S }
      ? CheckedDefaults<D[K], SchemaValue<S>>
      : unknown;
};

/**
 * Compile-time check of the two values every definition carries.
 * @typeParam F - One feature definition.
 * @typeParam T - Values it accepts.
 */
export type CheckedDefaults<F, T> = {
  readonly [P in 'default' | 'safeDefault']: F extends { readonly [N in P]: T }
    ? unknown
    : Mismatch<T>;
};

const keyPattern = /^[a-z][a-zA-Z0-9_]*(\.[a-z][a-zA-Z0-9_]*)*$/;
export const variantPattern = /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/;
const attributePattern = /^[a-z][a-zA-Z0-9_]*$/;
const purposes = [
  'developer',
  'operational',
  'release',
  'experiment',
  'entitlement',
  'labs',
  'infrastructure',
  'migration',
  'product',
];
export const lifecycles = [
  'draft',
  'internal',
  'alpha',
  'beta',
  'preview',
  'ga',
  'deprecated',
  'retired',
  'archived',
];

export type FieldCheck = (value: JsonValue, path: string, check: Check) => void;
/** Field checks by name. A trailing `!` marks a required field. */
export type Shape = Readonly<Record<string, FieldCheck>>;

/** Check an object field by field. Unknown fields are rejected, never ignored. */
export function checkShape(input: JsonValue, path: string, shape: Shape, check: Check): boolean {
  if (!isObject(input)) {
    check.report(path, 'type');
    return false;
  }
  for (const name of Object.keys(input)) {
    // The marker is not part of a name, so a document cannot use it to pass as a known field.
    const field = name.endsWith('!') ? undefined : (own(shape, name) ?? own(shape, `${name}!`));
    if (field) field(input[name], join(path, name), check);
    else check.report(join(path, name), 'unknown-field');
  }
  let complete = true;
  for (const name of Object.keys(shape)) {
    if (!name.endsWith('!') || Object.hasOwn(input, name.slice(0, -1))) continue;
    check.report(join(path, name.slice(0, -1)), 'missing-field');
    complete = false;
  }
  return complete;
}

export const text: FieldCheck = (value, path, check) => {
  if (typeof value !== 'string' || value === '') check.report(path, 'type');
};
export const flag: FieldCheck = (value, path, check) => {
  if (typeof value !== 'boolean') check.report(path, 'type');
};
export const any: FieldCheck = () => {};
export const integer =
  (min: number, max: number = Number.MAX_SAFE_INTEGER): FieldCheck =>
  (value, path, check) => {
    if (typeof value !== 'number' || !Number.isSafeInteger(value)) check.report(path, 'type');
    else if (value < min || value > max) check.report(path, 'range');
  };
export const oneOf =
  (...accepted: readonly string[]): FieldCheck =>
  (value, path, check) => {
    if (typeof value !== 'string' || !accepted.includes(value)) check.report(path, 'invalid-value');
  };
export const listOf =
  (item: FieldCheck): FieldCheck =>
  (value, path, check) => {
    if (!Array.isArray(value)) return check.report(path, 'type');
    value.forEach((entry: JsonValue, i) => {
      item(entry, join(path, i), check);
    });
    if (new Set(value).size !== value.length) check.report(path, 'duplicate-id');
  };
/** An object with exactly the given fields. */
const shaped =
  (shape: Shape): FieldCheck =>
  (value, path, check) =>
    void checkShape(value, path, shape, check);
/** An object with any field names. */
export const recordOf =
  (item: FieldCheck): FieldCheck =>
  (value, path, check) => {
    if (!isObject(value)) return check.report(path, 'type');
    for (const name of Object.keys(value)) item(value[name], join(path, name), check);
  };
const finite: FieldCheck = (value, path, check) => {
  if (typeof value !== 'number') check.report(path, 'type');
};
/** Links are shown to users and administrators, so only inert schemes are accepted. */
const link: FieldCheck = (value, path, check) => {
  if (typeof value !== 'string' || !/^(https?:\/\/|\/(?!\/))/i.test(value))
    check.report(path, 'invalid-value');
};

const stringLimits: Shape = {
  enum: (value, path, check) => {
    listOf(text)(value, path, check);
    if (Array.isArray(value) && !value.length) check.report(path, 'range');
  },
  maxBytes: integer(0, limits.stringBytes),
};
const numberLimits: Shape = { min: finite, max: finite, integer: flag };

function checkSchema(input: JsonValue, path: string, check: Check, depth = 1): boolean {
  if (!isObject(input)) {
    check.report(path, 'type');
    return false;
  }
  if (depth > limits.valueDepth) {
    check.report(path, 'limit');
    return false;
  }
  const before = check.count;
  const { type } = input;
  if (type === 'boolean') checkShape(input, path, { 'type!': any }, check);
  else if (type === 'string') checkShape(input, path, { 'type!': any, ...stringLimits }, check);
  else if (type === 'number') checkShape(input, path, { 'type!': any, ...numberLimits }, check);
  else if (type === 'array')
    checkShape(
      input,
      path,
      {
        'type!': any,
        'items!': (value, at) => void checkSchema(value, at, check, depth + 1),
        maxItems: integer(0, limits.items),
      },
      check,
    );
  else if (type === 'object') {
    checkShape(
      input,
      path,
      {
        'type!': any,
        'properties!': recordOf((value, at) => void checkSchema(value, at, check, depth + 1)),
        optional: listOf(text),
      },
      check,
    );
    const { optional, properties } = input;
    if (Array.isArray(optional) && isObject(properties))
      for (const name of optional)
        if (typeof name === 'string' && !Object.hasOwn(properties, name))
          check.report(join(path, 'optional'), 'invalid-value');
  } else check.report(join(path, 'type'), 'invalid-value');
  return check.count === before;
}

const sets = new WeakMap<readonly string[], ReadonlySet<string>>();
/** Membership in a frozen list, without scanning it for every value of a large document. */
export function among(list: readonly string[], value: string): boolean {
  let set = sets.get(list);
  if (!set) {
    set = new Set(list);
    sets.set(list, set);
  }
  return set.has(value);
}

/** Required fields by schema, so that checking a value does not search the optional ones. */
const required = new WeakMap<ObjectSchema, readonly string[]>();
function requiredFields(schema: ObjectSchema): readonly string[] {
  let names = required.get(schema);
  if (!names) {
    const optional = new Set(schema.optional);
    names = Object.keys(schema.properties).filter((name) => !optional.has(name));
    required.set(schema, names);
  }
  return names;
}

/** Whether a value satisfies a validated schema. */
export function matches(value: JsonValue, schema: ValueSchema): boolean {
  switch (schema.type) {
    case 'boolean':
      return typeof value === 'boolean';
    case 'string':
      return (
        typeof value === 'string' &&
        (!schema.enum || among(schema.enum, value)) &&
        (schema.maxBytes === undefined || utf8Length(value) <= schema.maxBytes)
      );
    case 'number':
      return (
        typeof value === 'number' &&
        (schema.min === undefined || value >= schema.min) &&
        (schema.max === undefined || value <= schema.max) &&
        (!schema.integer || Number.isSafeInteger(value))
      );
    case 'array':
      return (
        Array.isArray(value) &&
        (schema.maxItems === undefined || value.length <= schema.maxItems) &&
        value.every((item: JsonValue) => matches(item, schema.items))
      );
    case 'object':
      return (
        isObject(value) &&
        requiredFields(schema).every((name) => Object.hasOwn(value, name)) &&
        Object.keys(value).every(
          (name) =>
            Object.hasOwn(schema.properties, name) && matches(value[name], schema.properties[name]),
        )
      );
  }
}

/** Whether a value is acceptable for a feature. */
export function accepts(definition: FeatureDefinition, value: JsonValue | undefined): boolean {
  if (value === undefined) return false;
  switch (definition.kind) {
    case 'boolean':
      return typeof value === 'boolean';
    case 'variant':
      return typeof value === 'string' && among(definition.variants, value);
    case 'string':
    case 'number':
      return matches(value, { ...definition.schema, type: definition.kind } as ValueSchema);
    case 'json':
      return matches(value, definition.schema);
  }
}

function checkFeature(
  input: JsonValue,
  path: string,
  attributes: ReadonlyMap<string, AttributeType>,
  check: Check,
) {
  if (!isObject(input)) return check.report(path, 'type');
  const { kind } = input;
  const before = check.count;
  const shape: Record<string, FieldCheck> = {
    'kind!': oneOf('boolean', 'variant', 'string', 'number', 'json'),
    'default!': any,
    'safeDefault!': any,
    purpose: listOf(oneOf(...purposes)),
    visibility: oneOf('client-resolved', 'server-resolved', 'server-only'),
    authority: shaped({
      tenant: oneOf('restrict', 'assign'),
      user: oneOf('eligible-preference'),
      server: oneOf('enforce'),
    }),
    labs: shaped({
      'label!': text,
      description: text,
      optInVariant: text,
      optOutVariant: text,
      channels: listOf(text),
      eligibility: (condition, to) => checkCondition(condition, to, { attributes }, check),
      releaseNotesUrl: link,
      feedbackUrl: link,
      graduated: flag,
    }),
    requires: listOf(shaped({ 'feature!': text, 'equals!': any })),
    group: shaped({
      'name!': text,
      'priority!': integer(Number.MIN_SAFE_INTEGER),
      activeVariants: listOf(text),
    }),
    requiredCapabilities: listOf(text),
    bootstrap: oneOf('default', 'unavailable'),
    onExpired: oneOf('unavailable', 'last-known-good'),
    owner: text,
    description: text,
    lifecycle: oneOf(...lifecycles),
    tags: listOf(text),
    links: listOf(link),
    reviewAtMs: integer(0),
  };
  if (kind === 'variant') {
    shape['variants!'] = listOf((value, at) => {
      if (typeof value !== 'string' || !variantPattern.test(value)) check.report(at, 'invalid-key');
    });
    shape.variantMetadata = recordOf(
      shaped({ deprecated: flag, requiredCapabilities: listOf(text) }),
    );
  }
  if (kind === 'json') shape['schema!'] = (value, at) => void checkSchema(value, at, check);
  if (kind === 'string' || kind === 'number')
    shape.schema = shaped(kind === 'string' ? stringLimits : numberLimits);
  checkShape(input, path, shape, check);
  if (check.count > before) return;

  // The shape is sound from here on, so the definition can be read with its real type.
  const feature = input as unknown as FeatureDefinition;
  for (const name of ['default', 'safeDefault'] as const)
    if (!accepts(feature, feature[name])) check.report(join(path, name), 'invalid-value');
  if (feature.kind === 'boolean' && (feature.safeDefault as boolean) === true)
    check.report(join(path, 'safeDefault'), 'unsafe-default');
  if (
    feature.kind === 'boolean' &&
    feature.default &&
    feature.purpose?.includes('operational') &&
    !feature.authority?.server &&
    !feature.bootstrap
  )
    check.report(join(path, 'bootstrap'), 'unsafe-default');
  if (feature.kind === 'variant') {
    for (const name of Object.keys(feature.variantMetadata ?? {}))
      if (!among(feature.variants, name))
        check.report(join(path, `variantMetadata.${name}`), 'invalid-value');
    // Anything but text has been reported, and could throw when used as a name.
    const { safeDefault } = feature as { safeDefault: unknown };
    if (
      typeof safeDefault === 'string' &&
      own(feature.variantMetadata, safeDefault)?.requiredCapabilities?.length
    )
      check.report(join(path, 'safeDefault'), 'unsafe-default');
  }
  const { labs, group } = feature;
  if (labs) {
    if (!feature.authority?.user) check.report(join(path, 'labs'), 'authority');
    if (feature.kind === 'variant') {
      for (const name of ['optInVariant', 'optOutVariant'] as const)
        if (!accepts(feature, labs[name]))
          check.report(join(path, `labs.${name}`), 'invalid-value');
      if (labs.optInVariant === labs.optOutVariant) check.report(join(path, 'labs'), 'ambiguous');
    } else if (feature.kind !== 'boolean' || labs.optInVariant || labs.optOutVariant)
      check.report(join(path, 'labs'), 'invalid-value');
  } else if (feature.authority?.user && feature.kind !== 'boolean' && feature.kind !== 'variant')
    check.report(join(path, 'authority.user'), 'authority');
  if (group) {
    const active = group.activeVariants;
    const at = join(path, 'group.activeVariants');
    if (feature.kind === 'variant') {
      if (!active?.length || !active.every((name) => among(feature.variants, name)))
        check.report(at, 'invalid-value');
      else if (active.includes(feature.safeDefault)) check.report(at, 'unsafe-default');
    } else if (feature.kind !== 'boolean' || active)
      check.report(join(path, 'group'), 'invalid-value');
  }
}

/** Definitions with the indexes evaluation needs. */
export interface Compiled {
  readonly manifest: FeatureManifest;
  readonly attributes: ReadonlyMap<string, AttributeType>;
  readonly keys: readonly string[];
  readonly index: ReadonlyMap<string, number>;
  readonly definitions: readonly FeatureDefinition[];
  /** Prerequisite indexes, parallel to `definition.requires`. */
  readonly requires: readonly (readonly number[])[];
  /** Members of the feature's exclusion group by descending priority. */
  readonly groups: readonly (readonly number[] | undefined)[];
  /** Features that require this one. */
  readonly dependents: readonly (readonly number[])[];
}

/** Features whose decision may change when the given ones do. */
export function spread(graph: Compiled, changed: Iterable<number>): Set<number> {
  const affected = new Set(changed);
  const groups = new Set<readonly number[]>();
  for (const i of affected) {
    for (const dependent of graph.dependents[i]) affected.add(dependent);
    const group = graph.groups[i];
    if (!group || groups.has(group)) continue;
    groups.add(group);
    for (const member of group) affected.add(member);
  }
  return affected;
}

const compiled = new WeakMap<object, Compiled>();

function compileGraph(manifest: FeatureManifest, check: Check): Compiled {
  const attributes = new Map<string, AttributeType>(
    Object.entries({ ...builtinAttributes, ...manifest.attributes }),
  );
  const keys = Object.keys(manifest.features);
  const index = new Map(keys.map((key, i) => [key, i]));
  const definitions = keys.map((key) => manifest.features[key]);
  const dependents = keys.map(() => new Set<number>());
  const members = new Map<string, number[]>();
  definitions.forEach(({ group }, i) => {
    if (!group) return;
    const list = members.get(group.name);
    if (list) list.push(i);
    else members.set(group.name, [i]);
  });
  const requires = definitions.map((definition, i) => {
    const seen = new Set<number>();
    return (definition.requires ?? []).flatMap(({ feature, equals }, n) => {
      const at = `features.${keys[i]}.requires.${n}`;
      const target = index.get(feature);
      if (target === undefined) {
        check.report(`${at}.feature`, 'unknown-feature');
        return [];
      }
      if (definitions[target].kind === 'json' || !accepts(definitions[target], equals))
        check.report(`${at}.equals`, 'invalid-value');
      if (seen.has(target)) check.report(`${at}.feature`, 'duplicate-id');
      seen.add(target);
      dependents[target].add(i);
      return target;
    });
  });
  const groups: (readonly number[] | undefined)[] = keys.map(() => undefined);
  const priority = (i: number) => definitions[i].group?.priority as number;
  for (const list of members.values()) {
    list.sort((a, b) => priority(b) - priority(a));
    list.forEach((member, n) => {
      if (n > 0 && priority(list[n - 1]) === priority(member))
        check.report(`features.${keys[member]}.group.priority`, 'ambiguous');
      groups[member] = list;
    });
  }
  // A group is decided as one step, so cycles and depth are measured with each group collapsed.
  const node = (i: number) => groups[i]?.[0] ?? i;
  const depth = new Map<number, number>();
  const open = new Set<number>();
  for (const start of keys.keys()) {
    const stack: { id: number; next: number[]; depth: number }[] = [];
    const enter = (id: number) => {
      open.add(id);
      stack.push({
        id,
        next: (groups[id] ?? [id]).flatMap((i) => requires[i].map(node)),
        depth: 1,
      });
    };
    if (!depth.has(node(start))) enter(node(start));
    while (stack.length) {
      const top = stack[stack.length - 1];
      const target = top.next.pop();
      if (target === undefined) {
        open.delete(top.id);
        depth.set(top.id, top.depth);
        stack.pop();
        const parent = stack.at(-1);
        if (parent) parent.depth = Math.max(parent.depth, top.depth + 1);
        if (top.depth === limits.dependencyDepth + 1)
          check.report(`features.${keys[top.id]}.requires`, 'limit');
      } else if (open.has(target)) check.report(`features.${keys[top.id]}.requires`, 'cycle');
      else if (depth.has(target))
        top.depth = Math.max(top.depth, (depth.get(target) as number) + 1);
      else enter(target);
    }
  }
  return {
    manifest,
    attributes,
    keys,
    index,
    definitions,
    requires,
    groups,
    dependents: dependents.map((set) => [...set]),
  };
}

/** Validate untrusted manifest data. Returns the frozen manifest when there are no issues. */
export function checkManifest(input: unknown): { manifest?: FeatureManifest; check: Check } {
  const check = new Check();
  const data = copyJson(input, '', check);
  if (check.issues.length) return { check };
  const attributes = new Map<string, AttributeType>(Object.entries(builtinAttributes));
  checkShape(
    data,
    '',
    {
      'schemaVersion!': (value, path) => {
        if (value !== 1) check.report(path, 'unsupported-version');
      },
      'id!': text,
      'attributes!': (value, path) => {
        if (!isObject(value)) return check.report(path, 'type');
        for (const name of Object.keys(value)) {
          if (!attributePattern.test(name) || Object.hasOwn(builtinAttributes, name))
            check.report(join(path, name), 'invalid-key');
          oneOf('string', 'number', 'boolean', 'string[]')(value[name], join(path, name), check);
          attributes.set(name, value[name] as AttributeType);
        }
      },
      'features!': any,
    },
    check,
  );
  const features = (data as JsonObject)?.features;
  if (!isObject(features)) check.report('features', 'type');
  else
    for (const key of Object.keys(features)) {
      if (!keyPattern.test(key)) check.report(join('features', key), 'invalid-key');
      checkFeature(features[key], join('features', key), attributes, check);
    }
  if (check.issues.length) return { check };
  const manifest = data as unknown as FeatureManifest;
  const graph = compileGraph(manifest, check);
  if (check.issues.length) return { check };
  compiled.set(manifest, graph);
  return { manifest, check };
}

/** Indexes of a manifest, validating it first unless {@link defineFeatures} already did. */
export function compile(manifest: FeatureManifest): Compiled {
  const known = compiled.get(manifest);
  if (known) return known;
  const { manifest: valid, check } = checkManifest(manifest);
  check.raise('invalid-definitions', 'Invalid feature definitions');
  return compiled.get(valid as FeatureManifest) as Compiled;
}

/**
 * Validate feature definitions and freeze a copy of them.
 * @typeParam D - Literal type of the definitions, kept for typed keys and values.
 * @param features - Definitions by key, such as `app.home`.
 * @param options - Manifest identifier and declared context attributes.
 * @returns A frozen manifest that is plain JSON.
 * @throws {@link FeaturesError} listing every problem found.
 */
export function defineFeatures<const D extends FeatureMap>(
  features: D & CheckedFeatures<D>,
  options: DefineOptions = {},
): FeatureManifest<D> {
  return compile({
    schemaVersion: 1,
    id: options.id ?? 'default',
    attributes: options.attributes ?? {},
    features,
  }).manifest as FeatureManifest<D>;
}
