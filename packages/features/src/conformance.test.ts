// Replays spec/features/v1/conformance. The fixtures are normative and written by hand; this
// file never writes them, and a missing or empty one fails.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { bucket, bucketAlgorithm } from './bucket.js';
import { type AttributeType, holds } from './conditions.js';
import { configured, createFeatures, defineFeatures } from './index.js';
import { own } from './json.js';
import { parseJson, validateConfig, validateManifest, validateTenantConfig } from './schema.js';

const spec = `${import.meta.dir}/../../../spec/features/v1`;
// biome-ignore lint/suspicious/noExplicitAny: fixtures are heterogeneous JSON.
type Json = any;
const load = (name: string): Json => {
  const data = JSON.parse(readFileSync(`${spec}/conformance/${name}.json`, 'utf8'));
  expect(data.format).toBe(`joinbud-features-${name}`);
  expect(data.version).toBe(1);
  expect(data.cases.length).toBeGreaterThan(0);
  return data;
};

function replay(entry: Json) {
  const manifest = validateManifest(entry.manifest);
  if (!manifest.ok) throw new Error(JSON.stringify(manifest.issues));
  const project = entry.config?.project ?? entry.project;
  const engine = createFeatures({
    definitions: manifest.value,
    project: project && configured(project),
    environment: entry.context.environment,
    config: entry.config,
    static: entry.static,
    overrides: entry.overrides,
  });
  if (entry.tenant)
    expect(engine.apply(entry.tenant, entry.tenant.tenantId)).toMatchObject({ ok: true });
  const scope = engine.scope(entry.context, {
    preferences: entry.preferences,
    assignments: entry.assignments,
  });
  for (const [key, expected] of Object.entries<Json>(entry.expected)) {
    const { revision, ...decision } = scope.evaluate(key);
    expect(revision).toBe(entry.config?.revision ?? 0);
    const variant = entry.manifest.features[key].kind === 'variant';
    expect(decision).toEqual({
      key,
      ...(entry.tenant?.tenantId === entry.context.tenantId && entry.tenant
        ? { tenantRevision: entry.tenant.revision }
        : {}),
      ...(variant ? { variant: expected.value } : {}),
      ...expected,
    });
    // The trace takes the same path as the decision.
    expect(scope.explain(key).decision).toEqual(scope.evaluate(key));
  }
}

for (const name of ['decisions', 'rollouts'])
  describe(`conformance: ${name}`, () => {
    for (const entry of load(name).cases) test(entry.name, () => replay(entry));
  });

test('conformance: conditions', () => {
  const { cases, builtins } = load('conditions');
  for (const { condition, attributes, result } of cases)
    expect([
      condition,
      attributes,
      holds(condition, (name) => own(attributes, name)) ?? null,
    ]).toEqual([condition, attributes, result]);
  const definitions = defineFeatures(
    { probe: { kind: 'boolean', default: false, safeDefault: false } },
    { attributes: { plan: 'string' as AttributeType } },
  );
  for (const { condition, context, result } of builtins) {
    const rules = (test: Json) => ({
      schemaVersion: 1,
      revision: 1,
      project: 'p',
      environment: context.environment,
      manifestId: 'default',
      features: { probe: { ruleAssignments: [{ id: 'r', if: test, value: true }] } },
    });
    const enabled = (test: Json) =>
      createFeatures({
        definitions,
        project: configured('p'),
        environment: context.environment,
        config: rules(test),
      })
        .scope(context)
        .isEnabled('probe');
    // Two probes tell false from unknown.
    expect([condition, enabled(condition), enabled({ not: condition })]).toEqual([
      condition,
      result === true,
      result === false,
    ]);
  }
});

test('conformance: buckets', () => {
  const { algorithm, buckets } = load('rollouts');
  expect(algorithm).toBe(bucketAlgorithm);
  expect(buckets.length).toBeGreaterThan(200);
  for (const { fields, bucket: expected } of buckets)
    expect([fields, (bucket as Json)(...fields)]).toEqual([fields, expected]);
});

/** The part of JSON Schema that schema.json uses. Any other keyword throws. */
function conforms(value: Json, schema: Json, root: Json): boolean {
  if (schema === true) return true;
  const isRecord = typeof value === 'object' && value !== null && !Array.isArray(value);
  const typeOf = (name: string) =>
    name === 'integer'
      ? Number.isInteger(value)
      : name === 'object'
        ? isRecord
        : name === 'array'
          ? Array.isArray(value)
          : typeof value === name;
  const recur = (item: Json, part: Json) => conforms(item, part, root);
  const checks: Record<string, (rule: Json) => boolean> = {
    $schema: () => true,
    $comment: () => true,
    $defs: () => true,
    title: () => true,
    $ref: (rule) => recur(value, root.$defs[rule.split('/').at(-1)]),
    oneOf: (rule) => rule.filter((part: Json) => recur(value, part)).length === 1,
    type: (rule) => [rule].flat().some(typeOf),
    const: (rule) => value === rule,
    enum: (rule) => rule.includes(value),
    minimum: (rule) => value >= rule,
    maximum: (rule) => value <= rule,
    minLength: (rule) => value.length >= rule,
    pattern: (rule) => new RegExp(rule).test(value),
    items: (rule) => value.every((item: Json) => recur(item, rule)),
    minItems: (rule) => value.length >= rule,
    maxItems: (rule) => value.length <= rule,
    uniqueItems: () => new Set(value).size === value.length,
    required: (rule) => rule.every((name: string) => Object.hasOwn(value, name)),
    minProperties: (rule) => Object.keys(value).length >= rule,
    maxProperties: (rule) => Object.keys(value).length <= rule,
    propertyNames: (rule) => Object.keys(value).every((name) => recur(name, rule)),
    properties: (rule) =>
      Object.keys(rule).every(
        (name) => !Object.hasOwn(value, name) || recur(value[name], rule[name]),
      ),
    additionalProperties: (rule) =>
      Object.keys(value).every(
        (name) =>
          Object.hasOwn(schema.properties ?? {}, name) ||
          (rule !== false && recur(value[name], rule)),
      ),
  };
  if (schema.type && !checks.type(schema.type)) return false;
  return Object.keys(schema).every((name) => {
    if (!checks[name]) throw new Error(`schema.json uses unsupported keyword ${name}`);
    if (name === 'pattern' && typeof value !== 'string') return false;
    return checks[name](schema[name]);
  });
}
const schema = JSON.parse(readFileSync(`${spec}/schema.json`, 'utf8'));

describe('conformance: invalid documents', () => {
  const { cases, text } = load('invalid');
  for (const { name, manifest, document, codes, shape } of cases)
    test(name, () => {
      const base = manifest && validateManifest(manifest);
      const result = !manifest
        ? validateManifest(document)
        : document.tenantId
          ? validateTenantConfig(base.value, document)
          : validateConfig(base.value, document);
      expect(result.ok).toBe(false);
      if (!result.ok)
        expect(result.issues.map(({ code }) => code as string)).toEqual(
          expect.arrayContaining(codes),
        );
      // schema.json and the validator must not drift apart.
      const kind = !manifest ? 'manifest' : document.tenantId ? 'tenantConfig' : 'config';
      expect(conforms(document, schema.$defs[kind], schema)).toBe(!shape);
    });
  for (const { name, json, codes } of text)
    test(`text: ${name}`, () => {
      const result = parseJson(json);
      expect(result.ok ? [] : result.issues.map(({ code }) => code)).toEqual(codes);
    });
});

test('schema.json accepts every valid fixture document', () => {
  for (const name of ['decisions', 'rollouts'])
    for (const { manifest, config, tenant } of load(name).cases)
      for (const [kind, document] of Object.entries({ manifest, config, tenantConfig: tenant }))
        if (document && !conforms(document, schema.$defs[kind], schema))
          throw new Error(`${kind}: ${JSON.stringify(document)}`);
});
