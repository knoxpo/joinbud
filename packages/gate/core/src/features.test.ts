import { describe, expect, spyOn, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { bucket } from './bucket.js';
import {
  configured,
  createFeatures,
  type Decision,
  defineFeatures,
  type EvaluationContext,
  type FeatureMap,
  FeaturesError,
} from './index.js';
import { canonicalJson, parseJson, validateConfig, validateManifest } from './schema.js';
import { createTestFeatures } from './testing.js';

const flag = { kind: 'boolean', default: false, safeDefault: false } as const;
const definitions = defineFeatures(
  {
    'app.home': {
      kind: 'variant',
      variants: ['classic', 'modern'],
      default: 'classic',
      safeDefault: 'classic',
      authority: { user: 'eligible-preference', tenant: 'restrict', server: 'enforce' },
      bootstrap: 'default',
      labs: { label: 'Home', optInVariant: 'modern', optOutVariant: 'classic', channels: ['beta'] },
    },
    'app.export': flag,
    'app.child': { ...flag, default: true, requires: [{ feature: 'app.export', equals: true }] },
    'app.limits': {
      kind: 'json',
      schema: { type: 'object', properties: { max: { type: 'number' } } },
      default: { max: 1 },
      safeDefault: { max: 0 },
    },
  },
  { attributes: { plan: 'string' } },
);
const envelope = {
  schemaVersion: 1,
  project: 'shop',
  environment: 'production',
  manifestId: 'default',
};
const config = (revision: number, features: object = {}, extra: object = {}) => ({
  ...envelope,
  revision,
  features,
  ...extra,
});
const context: EvaluationContext = { environment: 'production', nowMs: 1000 };
const create = (options: object = {}) =>
  createFeatures({
    definitions,
    project: configured('shop'),
    environment: 'production',
    ...options,
  });
const codeOf = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    if (error instanceof FeaturesError) return error.code;
    throw error;
  }
  return 'no error';
};

test('A-01: evaluates without a project, provider or configuration', () => {
  const scope = createFeatures({ definitions }).scope({ environment: 'dev', nowMs: 0 });
  expect(scope.isEnabled('app.export')).toBe(false);
  expect(scope.variant('app.home')).toBe('classic');
  expect(scope.value('app.limits')).toEqual({ max: 1 });
  expect(scope.evaluateMany(['app.home', 'app.export'])['app.home'].reason).toBe('default');
});

test('A-02: no dependencies, no foreign imports, no host globals', () => {
  const root = `${import.meta.dir}/..`;
  const manifest = JSON.parse(readFileSync(`${root}/package.json`, 'utf8'));
  for (const field of ['dependencies', 'peerDependencies', 'optionalDependencies'])
    expect(manifest[field]).toBeUndefined();
  const build = JSON.parse(readFileSync(`${root}/tsconfig.build.json`, 'utf8'));
  // Without DOM or Node types, a host global does not type-check in the build.
  expect(build.compilerOptions).toMatchObject({ types: [], lib: ['ES2023'] });
  for (const file of readdirSync(import.meta.dir, { recursive: true }) as string[]) {
    if (!file.endsWith('.ts') || file.endsWith('.test.ts')) continue;
    // The commands of `joinbud gate` run in Node or Bun and are not exported.
    if (['cli.ts', 'cli-files.ts'].includes(file)) continue;
    const source = readFileSync(`${import.meta.dir}/${file}`, 'utf8');
    expect([file, source.includes("from './cli")]).toEqual([file, false]);
    expect([file, source.match(/(from |import\(|import )['"](?!\.)[^'"]+['"]/g) ?? []]).toEqual([
      file,
      [],
    ]);
    expect([file, /\b(eval|Function|Date\.now|Math\.random)\(/.test(source)]).toEqual([
      file,
      false,
    ]);
  }
});

describe('A-03: validation', () => {
  test('definitions and results are frozen copies', () => {
    const source = { 'a.b': { ...flag, tags: ['x'] } };
    const manifest = defineFeatures(source);
    source['a.b'].tags.push('y');
    expect(manifest.features['a.b'].tags as readonly string[]).toEqual(['x']);
    expect(Object.isFrozen(manifest.features['a.b'].tags)).toBe(true);
    const input = config(1, { 'app.limits': { assign: { max: 7 } } });
    const engine = create({ config: input });
    (input.features as Record<string, { assign: { max: number } }>)['app.limits'].assign.max = 9;
    const value = engine.scope(context).value('app.limits');
    expect(value).toEqual({ max: 7 });
    expect(Object.isFrozen(value)).toBe(true);
  });
  test('rejects input that is not plain JSON', () => {
    const engine = create();
    const hostile: unknown[] = [
      null,
      'text',
      [],
      config(1, JSON.parse('{"__proto__":{"killSwitch":true}}')),
      config(1, { 'app.limits': { assign: { max: Number.NaN } } }),
      config(1, { 'app.limits': { assign: { max: Number.POSITIVE_INFINITY } } }),
      config(1, {}, { project: '\ud800' }),
      config(1, {}, { project: new Date(0) }),
      config(1, {
        get 'app.export'() {
          return {};
        },
      }),
      config(1, { 'app.export': () => true }),
      config(1, {}, { [Symbol('x')]: 1 }),
    ];
    let nested: unknown = 1;
    for (let i = 0; i < 100_000; i++) nested = [nested];
    hostile.push(config(1, { 'app.limits': { assign: nested } }));
    for (const input of hostile)
      expect(engine.apply(input)).toMatchObject({ ok: false, code: 'invalid' });
    expect(engine.config).toBeUndefined();
    expect(({} as Record<string, unknown>).killSwitch).toBeUndefined();
  });
  test('a long string cannot hide a repeated field', () => {
    for (const filler of ['x', '\\"', '\\\\']) {
      const long = `"${filler.repeat(8_000_000 / filler.length)}"`;
      const text = `{"a":${long},"a":1,"features":{"f":{"killSwitch":true},"f":{}}}`;
      expect(parseJson(text)).toMatchObject({ ok: false, issues: [{ code: 'duplicate-key' }] });
      expect(parseJson(`{"a":${long},"b":[{"a":1},{"a":2}]}`).ok).toBe(true);
    }
  });
  test('arrays are held to the same rules as objects', () => {
    let calls = 0;
    const getter = Object.defineProperty(['x'], 0, { get: () => `c${calls++}`, enumerable: true });
    const endless = Object.assign(['x'], {
      *[Symbol.iterator]() {
        for (let i = 0; i < 5000; i++) yield `t${i}`;
      },
    });
    const thrower = new Proxy(['x'], {
      getOwnPropertyDescriptor() {
        throw new Error('trap');
      },
    });
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();
    // biome-ignore lint/suspicious/noSparseArray: the hole is the point.
    const sparse = ['x', , 'y'];
    for (const tags of [getter, endless, thrower, sparse, Object.assign(['x'], { extra: 1 })])
      expect(validateManifest({ ...definitions, features: { a: { ...flag, tags } } }).ok).toBe(
        false,
      );
    expect(calls).toBe(0);
    expect(create().apply(revoked.proxy)).toMatchObject({ ok: false, code: 'invalid' });
    expect(create().apply(thrower)).toMatchObject({ ok: false, code: 'invalid' });
    expect(codeOf(() => create().scope(revoked.proxy as EvaluationContext))).toBe(
      'invalid-context',
    );
  });
  test('field names obey the string limit', () => {
    const named = (length: number) =>
      validateManifest({ ...definitions, features: { ['f'.repeat(length)]: flag } });
    expect([named(4096).ok, named(4097).ok]).toEqual([true, false]);
  });
  test('every kind of schema may be 16 levels deep, and no deeper', () => {
    const nested = (depth: number, wrap: (inner: object) => object) => {
      let schema: object = { type: 'boolean' };
      for (let i = 1; i < depth; i++) schema = wrap(schema);
      return schema;
    };
    const wraps = [
      { wrap: (items: object) => ({ type: 'array', items }), value: [] },
      {
        wrap: (x: object) => ({ type: 'object', properties: { x }, optional: ['x'] }),
        value: {},
      },
    ];
    for (const { wrap, value } of wraps)
      expect(
        [16, 17].map(
          (depth) =>
            validateManifest({
              ...definitions,
              features: {
                a: {
                  kind: 'json',
                  schema: nested(depth, wrap),
                  default: value,
                  safeDefault: value,
                },
              },
            }).ok,
        ),
      ).toEqual([true, false]);
  });
  test('membership in a long list costs the same as in a short one', () => {
    const names = Array.from({ length: 1000 }, (_, i) => `v${i}`);
    const strings = { type: 'string', enum: names } as const;
    const manifest = defineFeatures({
      a: {
        kind: 'json',
        schema: { type: 'array', items: { type: 'array', items: strings } },
        default: [],
        safeDefault: [],
      },
    });
    const last = Array.from({ length: 1000 }, () => 'v999');
    const assign = Array.from({ length: 1000 }, () => last);
    const start = performance.now();
    expect(validateConfig(manifest, config(1, { a: { assign } })).ok).toBe(true);
    const long = 'x'.repeat(10_000_000);
    expect(validateConfig(manifest, { a: Array(500).fill(long) }).ok).toBe(false);
    expect(performance.now() - start).toBeLessThan(2000);
  });
  test('a flood of problems still ends in a refusal, not an exception', () => {
    const noise = Object.fromEntries(Array.from({ length: 150 }, (_, i) => [`x${i}`, 1]));
    const manifest = (feature: object) =>
      validateManifest({ ...definitions, features: { a: { ...flag, ...noise }, b: feature } });
    for (const feature of [
      { kind: 'variant', default: 'x', safeDefault: 'x' },
      { kind: 'json', default: 1, safeDefault: 1 },
      { ...flag, group: 1, labs: 1 },
    ])
      expect(manifest(feature).ok).toBe(false);
    const engine = create();
    for (const window of [null, 1, {}])
      expect(
        engine.apply(config(1, { 'app.export': noise, 'app.home': { window } })),
      ).toMatchObject({ ok: false, code: 'invalid' });
  });
  test('validation work grows with the document, not with the schema or group size', () => {
    const names = Array.from({ length: 1000 }, (_, i) => `property${i}`);
    const wide = defineFeatures({
      a: {
        kind: 'json',
        schema: {
          type: 'object',
          properties: Object.fromEntries(names.map((name) => [name, { type: 'number' }])),
          optional: names,
        },
        default: {},
        safeDefault: {},
      },
    } as FeatureMap);
    const allocations = Array.from({ length: 1000 }, () => ({ value: {}, weightBps: 1 }));
    const rollout = { key: 'k', identity: 'subjectId', allocations };
    const ruleAssignments = Array.from({ length: 20 }, (_, i) => ({ id: `r${i}`, rollout }));
    const start = performance.now();
    expect(validateConfig(wide, config(1, { a: { ruleAssignments } })).ok).toBe(true);
    const group = (i: number) => ({ ...flag, group: { name: 'g', priority: i } });
    const crowd = defineFeatures(
      Object.fromEntries(Array.from({ length: 10_000 }, (_, i) => [`f${i}`, group(i)])),
    );
    const engine = createFeatures({
      definitions: crowd,
      project: configured('shop'),
      environment: 'production',
    });
    expect(engine.apply(config(1, { f1: { assign: true }, f9: { assign: true } })).ok).toBe(true);
    const scope = engine.scope(context);
    expect([scope.isEnabled('f1'), scope.isEnabled('f9')]).toEqual([false, true]);
    // Both took many seconds, or gigabytes, when the work was quadratic.
    expect(performance.now() - start).toBeLessThan(2000);
  });
  test('a prerequisite that does not exist is not reported as a cycle', () => {
    let issues: unknown;
    try {
      defineFeatures({ a: { ...flag, requires: [{ feature: 'gone', equals: true }] } });
    } catch (error) {
      ({ issues } = error as { issues: unknown });
    }
    expect(issues).toEqual([{ path: 'features.a.requires.0.feature', code: 'unknown-feature' }]);
  });
  test('a safe default that cannot be a name is refused, not thrown on', () => {
    const home = { kind: 'variant', variants: ['a'], default: 'a', variantMetadata: { a: {} } };
    const features = { home: { ...home, safeDefault: { toString: 'x' } } };
    expect(validateManifest({ schemaVersion: 1, id: 'm', attributes: {}, features })).toEqual({
      ok: false,
      issues: [{ path: 'features.home.safeDefault', code: 'invalid-value' }],
    });
  });
  test('feature names shared with Object.prototype are safe', () => {
    const manifest = defineFeatures({ toString: flag, valueOf: flag });
    const engine = createFeatures({
      definitions: manifest,
      project: configured('shop'),
      environment: 'production',
      config: config(1, { valueOf: { assign: true } }),
    });
    const scope = engine.scope(context);
    expect([scope.isEnabled('toString'), scope.isEnabled('valueOf')]).toEqual([false, true]);
    expect(scope.lookup('constructor').status).toBe('error');
  });
  test('context, options and overrides are checked', () => {
    const engine = create();
    for (const bad of [
      { environment: 'staging', nowMs: 0 },
      { environment: 'production', nowMs: 1.5 },
      { environment: 'production', nowMs: 0, tenant: 'typo' },
      { environment: 'production', nowMs: 0, subjectId: 7 },
    ])
      expect(codeOf(() => engine.scope(bad as EvaluationContext))).toBe('invalid-context');
    expect(codeOf(() => create({ overrides: { 'app.export': true } }))).toBe('overrides-forbidden');
    expect(codeOf(() => create({ environment: undefined }))).toBe('invalid-options');
    expect(codeOf(() => create({ static: { 'app.home': 'gone' } }))).toBe('invalid-options');
    expect(codeOf(() => create({ config: config(1, { nope: {} }) }))).toBe('invalid-config');
  });
  test('a long dependency chain is rejected, not overflowed', () => {
    const chain = (length: number): FeatureMap =>
      Object.fromEntries(
        Array.from({ length }, (_, i) => [
          `f${i}`,
          { ...flag, requires: i ? [{ feature: `f${i - 1}`, equals: true }] : [] },
        ]),
      );
    const deep = createFeatures({ definitions: defineFeatures(chain(256)) });
    expect(deep.scope(context).isEnabled('f255')).toBe(false);
    expect(codeOf(() => defineFeatures(chain(257)))).toBe('invalid-definitions');
    expect(codeOf(() => defineFeatures(chain(10_000)))).toBe('invalid-definitions');
  });
});

describe('A-04: preferences never bypass a denial', () => {
  const beta = { ...context, channel: 'beta' };
  test('an eligible user opts in and out', () => {
    const scope = create({ config: config(1) }).scope(beta);
    expect(scope.setPreference('app.home', 'modern')).toEqual({ ok: true });
    expect(scope.evaluate('app.home')).toMatchObject({ value: 'modern', reason: 'preference' });
    expect(scope.setPreference('app.home', 'classic')).toEqual({ ok: true });
    expect(scope.setPreference('app.home', undefined)).toEqual({ ok: true });
    expect(scope.preferences).toEqual({});
  });
  test('writes are refused with a stable code and change nothing', () => {
    const engine = create({ config: config(1) });
    const scope = engine.scope(beta);
    const held = scope.getSnapshot('app.home');
    expect(scope.setPreference('nope', true)).toEqual({ ok: false, code: 'unknown-feature' });
    expect(scope.setPreference('app.home', 'other')).toEqual({ ok: false, code: 'invalid-value' });
    expect(scope.setPreference('app.export', true)).toEqual({ ok: false, code: 'not-permitted' });
    expect(engine.scope(context).setPreference('app.home', 'modern')).toEqual({
      ok: false,
      code: 'not-permitted',
    });
    engine.apply(config(2, { 'app.home': { killSwitch: true } }));
    expect(scope.setPreference('app.home', 'modern')).toEqual({ ok: false, code: 'unavailable' });
    engine.apply(config(3, { 'app.home': { enforce: 'classic' } }));
    expect(scope.setPreference('app.home', 'modern')).toEqual({ ok: false, code: 'overruled' });
    expect(scope.preferences).toEqual({});
    engine.apply(config(4));
    expect(scope.getSnapshot('app.home').value).toBe(held.value);
  });
  test('an opt-out needs the same permission as an opt-in', () => {
    const scope = create({ config: config(1) }).scope({ ...context, channel: 'stable' });
    expect(scope.setPreference('app.home', 'classic')).toEqual({
      ok: false,
      code: 'not-permitted',
    });
    expect(scope.preferences).toEqual({});
  });
  test('a refused write keeps snapshot identity', () => {
    const scope = create({ config: config(1, { 'app.home': { killSwitch: true } }) }).scope(beta);
    const held = scope.getSnapshot('app.home');
    scope.setPreference('app.home', 'modern');
    expect(scope.getSnapshot('app.home')).toBe(held);
  });
  test('a kill switch and a tenant denial suppress a stored preference and keep it', () => {
    const engine = create({ config: config(1) });
    const scope = engine.scope(
      { ...beta, tenantId: 'acme' },
      { preferences: { 'app.home': 'modern' } },
    );
    expect(scope.variant('app.home')).toBe('modern');
    engine.apply(config(2, { 'app.home': { killSwitch: true } }));
    expect(scope.evaluate('app.home')).toMatchObject({ value: 'classic', available: false });
    engine.apply(config(3));
    engine.apply(config(1, { 'app.home': { deny: true } }, { tenantId: 'acme' }), 'acme');
    expect(scope.evaluate('app.home').reason).toBe('tenant-denied');
    engine.removeTenant('acme');
    expect(scope.variant('app.home')).toBe('modern');
    expect(scope.preferences).toEqual({ 'app.home': 'modern' });
  });
  test('property: no combination of choices makes a denied feature available', () => {
    const denials = [
      { killSwitch: true },
      { window: { startMs: 5000 } },
      { eligibility: { attribute: 'plan', op: 'eq', value: 'pro' } },
      { entitlement: { attribute: 'plan', op: 'eq', value: 'pro' } },
    ];
    for (const denial of denials)
      for (const enforce of [{}, { enforce: 'modern' }, { assign: 'modern' }])
        for (const statics of [undefined, { 'app.home': 'modern' }]) {
          const scope = create({
            config: config(1, { 'app.home': { ...denial, ...enforce } }),
            static: statics,
          }).scope(beta, {
            preferences: { 'app.home': 'modern' },
            assignments: { 'app.home': 'modern' },
          });
          expect(scope.evaluate('app.home')).toMatchObject({
            available: false,
            value: 'classic',
            status: 'unavailable',
          });
        }
  });
});

describe('A-05: rollouts', () => {
  const subjects = Array.from({ length: 2000 }, (_, i) => `u-${i}`);
  const selected = (percentageBps: number, key = 'home', revision = 1) => {
    const engine = create({
      config: config(revision, {
        'app.export': {
          ruleAssignments: [
            { id: 'r', rollout: { key, identity: 'subjectId', percentageBps, value: true } },
          ],
        },
      }),
    });
    return new Set(
      subjects.filter((subjectId) =>
        engine.scope({ ...context, subjectId }).isEnabled('app.export'),
      ),
    );
  };
  test('raising a percentage keeps everyone selected, and revisions do not reshuffle', () => {
    let previous = new Set<string>();
    for (const share of [0, 100, 1000, 2500, 5000, 9999, 10_000]) {
      const now = selected(share);
      for (const subject of previous) expect(now.has(subject)).toBe(true);
      expect(Math.abs(now.size - (share / 10_000) * 2000)).toBeLessThan(80);
      previous = now;
    }
    expect(selected(2500, 'home', 99)).toEqual(selected(2500));
  });
  test('two rollouts over sequential identifiers are independent (ADR-36)', () => {
    // Plain FNV-1a put between 0% and 35% of one 10% cohort into another.
    const cohort = (key: string) =>
      Array.from({ length: 20_000 }, (_, i) => i).filter(
        (i) => bucket('shop', 'production', key, '', 'subjectId', `u-${i}`) < 1000,
      );
    const cohorts = Array.from({ length: 12 }, (_, i) => new Set(cohort(`r${i}`)));
    for (const a of cohorts)
      for (const b of cohorts) {
        if (a === b) continue;
        const overlap = [...a].filter((i) => b.has(i)).length / a.size;
        expect(overlap).toBeGreaterThan(0.07);
        expect(overlap).toBeLessThan(0.13);
      }
  });
});

describe('A-08: atomic revisions', () => {
  test('stale, foreign and invalid configurations keep the last accepted one', () => {
    const engine = create({ config: config(5, { 'app.export': { assign: true } }) });
    const kept = engine.config;
    for (const revision of [1, 4, 5])
      expect(engine.apply(config(revision))).toMatchObject({ ok: false, code: 'stale-revision' });
    expect(engine.apply(config(6, {}, { project: 'other' }))).toMatchObject({
      code: 'scope-mismatch',
    });
    expect(engine.apply(config(6, {}, { environment: 'staging' }))).toMatchObject({
      code: 'scope-mismatch',
    });
    expect(engine.apply(config(6, { 'app.export': { assign: 1 } }))).toMatchObject({
      code: 'invalid',
    });
    expect(engine.config).toBe(kept);
  });
  test('an update made while another is being read is not overwritten', () => {
    const engine = create({ config: config(1) });
    const outer = new Proxy(config(2), {
      ownKeys(target) {
        engine.apply(config(9, { 'app.export': { killSwitch: true } }));
        return Reflect.ownKeys(target);
      },
    });
    expect(engine.apply(outer)).toMatchObject({ ok: false, code: 'stale-revision' });
    expect(engine.config?.revision).toBe(9);
  });
  test('a rollback is a new revision with old content', () => {
    const engine = create({ config: config(1, { 'app.export': { assign: true } }) });
    const scope = engine.scope(context);
    engine.apply(config(2));
    expect(scope.isEnabled('app.export')).toBe(false);
    expect(engine.apply(config(3, { 'app.export': { assign: true } }, { rollbackOf: 1 }))).toEqual({
      ok: true,
      revision: 3,
      changed: ['app.export'],
    });
    expect(scope.isEnabled('app.export')).toBe(true);
  });
  test('a pinned scope keeps its revision', () => {
    const engine = create({ config: config(1) });
    const pinned = engine.scope(context, { pinned: true });
    engine.apply(config(2, { 'app.export': { assign: true } }));
    expect(pinned.evaluate('app.export')).toMatchObject({ value: false, revision: 1 });
    expect(engine.scope(context).evaluate('app.export')).toMatchObject({
      value: true,
      revision: 2,
    });
  });
  test('the caller decides whose configuration it is, not the document', () => {
    const engine = create({ config: config(1) });
    const deny = { 'app.home': { deny: true } };
    // A tenant's document cannot become the project's by leaving out its tenant.
    expect(engine.apply(config(2, { 'app.export': { assign: true } }), 'a').ok).toBe(false);
    expect(engine.apply(config(1, deny, { tenantId: 'b' }), 'a')).toMatchObject({
      ok: false,
      code: 'scope-mismatch',
    });
    expect(engine.apply(config(2, deny, { tenantId: 'a' })).ok).toBe(false);
    expect(codeOf(() => create({ config: config(1, {}, { tenantId: 'a' }) }))).toBe(
      'invalid-config',
    );
    expect(engine.config?.revision).toBe(1);
    expect(engine.scope({ ...context, tenantId: 'b' }).evaluate('app.home').available).toBe(true);
  });
  test('forgetting a tenant does not let an older document back in', () => {
    const engine = create({ config: config(1) });
    const scope = engine.scope({ ...context, tenantId: 'a' });
    const denied = config(5, { 'app.home': { deny: true } }, { tenantId: 'a' });
    engine.apply(denied, 'a');
    engine.removeTenant('a');
    engine.removeTenant('a');
    expect(engine.apply(config(4, {}, { tenantId: 'a' }), 'a')).toMatchObject({
      ok: false,
      code: 'stale-revision',
    });
    // The same revision loads again, and other tenants are unaffected.
    expect(engine.apply(denied, 'a').ok).toBe(true);
    expect(scope.evaluate('app.home').reason).toBe('tenant-denied');
    expect(engine.apply(config(1, {}, { tenantId: 'b' }), 'b').ok).toBe(true);
  });
  test('a feature that waits for configuration also waits for the tenant', () => {
    const waiting = defineFeatures({
      pay: {
        ...flag,
        default: true,
        bootstrap: 'unavailable',
        authority: { tenant: 'restrict' },
      },
    });
    const engine = createFeatures({
      definitions: waiting,
      project: configured('shop'),
      environment: 'production',
      config: config(1),
    });
    const scope = engine.scope({ ...context, tenantId: 'a' });
    const heard: boolean[] = [];
    scope.subscribe('pay', (decision) => heard.push(decision.available));
    expect(scope.evaluate('pay')).toMatchObject({ available: false, reason: 'not-ready' });
    expect(engine.scope(context).isEnabled('pay')).toBe(true);
    engine.apply(config(1, {}, { tenantId: 'a' }), 'a');
    engine.removeTenant('a');
    expect(heard).toEqual([true, false]);
  });
  test('tenants have separate revisions and never see each other', () => {
    const engine = create({ config: config(1) });
    const scopes = ['a', 'b'].map((tenantId) => engine.scope({ ...context, tenantId }));
    engine.apply(config(7, { 'app.home': { deny: true } }, { tenantId: 'a' }), 'a');
    engine.apply(config(1, {}, { tenantId: 'b' }), 'b');
    expect(scopes.map((scope) => scope.evaluate('app.home').available)).toEqual([false, true]);
    expect(scopes.map((scope) => scope.evaluate('app.home').tenantRevision)).toEqual([7, 1]);
    expect(scopes.map((scope) => scope.lookup('gone').tenantRevision)).toEqual([7, 1]);
    expect(engine.scope(context).lookup('gone')).not.toHaveProperty('tenantRevision');
  });
});

describe('A-09: subscriptions', () => {
  test('only affected subscribers hear about a change, once and after the commit', () => {
    const engine = create({ config: config(1) });
    const scope = engine.scope(context);
    const heard: string[] = [];
    scope.subscribe('app.child', (d) => {
      heard.push(`child ${d.value}`);
      // The whole revision is visible from inside a listener.
      expect(scope.isEnabled('app.export')).toBe(true);
    });
    scope.subscribe('app.export', (d) => heard.push(`export ${d.value}`));
    scope.subscribe('app.home', () => heard.push('home'));
    engine.apply(config(2, { 'app.export': { assign: true } }));
    expect(heard).toEqual(['export true', 'child true']);
    engine.apply(config(3, { 'app.export': { assign: true, lifecycle: 'ga' } }));
    expect(heard).toHaveLength(2);
    expect(scope.evaluate('app.export').revision).toBe(3);
  });
  test('a group member hears about a change to another member', () => {
    const group = (priority: number) => ({ ...flag, group: { name: 'g', priority } });
    const engine = createFeatures({
      definitions: defineFeatures({ low: group(1), high: group(2) }),
      project: configured('shop'),
      environment: 'production',
      config: config(1, { low: { assign: true } }),
    });
    const heard: string[] = [];
    engine.scope(context).subscribe('low', ({ reason }) => heard.push(reason));
    engine.apply(config(2, { low: { assign: true }, high: { assign: true } }));
    engine.apply(config(3, { low: { assign: true } }));
    expect(heard).toEqual(['conflict', 'environment']);
  });
  test('an unrelated publication neither evaluates nor replaces a snapshot', () => {
    const engine = create({ config: config(1, { 'app.limits': { assign: { max: 3 } } }) });
    const scope = engine.scope(context);
    const snapshot = scope.getSnapshot('app.limits');
    const value = scope.value('app.limits');
    engine.apply(
      config(2, { 'app.limits': { assign: { max: 3 } }, 'app.export': { assign: true } }),
    );
    expect(scope.getSnapshot('app.limits')).toBe(snapshot);
    expect(scope.value('app.limits')).toBe(value);
    expect(scope.evaluate('app.limits').revision).toBe(2);
  });
  test('re-evaluation to an equal structured value keeps the snapshot', () => {
    const engine = create({ config: config(1, { 'app.limits': { assign: { max: 3 } } }) });
    const scope = engine.scope(context);
    const snapshot = scope.getSnapshot('app.limits');
    let calls = 0;
    scope.subscribe('app.limits', () => calls++);
    engine.apply(
      config(2, { 'app.limits': { ruleAssignments: [{ id: 'r', value: { max: 3 } }] } }),
    );
    scope.refreshTime(2000);
    expect(scope.evaluate('app.limits').reason).toBe('rule');
    expect(scope.getSnapshot('app.limits')).toBe(snapshot);
    expect(calls).toBe(0);
  });
  test('listeners see changes in commit order, including reentrant ones', () => {
    const engine = create({ config: config(1) });
    const scope = engine.scope(context);
    const heard: string[] = [];
    scope.subscribe('app.export', ({ value, revision }) => {
      heard.push(`first ${value}@${revision}`);
      if (revision === 2) engine.apply(config(3));
    });
    scope.subscribe('app.export', ({ value, revision }) =>
      heard.push(`second ${value}@${revision}`),
    );
    engine.apply(config(2, { 'app.export': { assign: true } }));
    expect(heard).toEqual(['first true@2', 'second true@2', 'first false@3', 'second false@3']);
  });
  test('a failing listener affects nobody else', () => {
    const errors: unknown[] = [];
    const engine = create({ config: config(1), onError: (error: unknown) => errors.push(error) });
    const scope = engine.scope(context);
    let calls = 0;
    scope.subscribe('app.export', () => {
      throw new Error('listener');
    });
    scope.subscribe('app.export', () => calls++);
    expect(engine.apply(config(2, { 'app.export': { assign: true } })).ok).toBe(true);
    expect([calls, errors.length]).toEqual([1, 1]);
    engine.apply(config(3));
    expect(calls).toBe(2);
  });
  test('disposing during a delivery silences everything still queued', () => {
    for (const target of ['scope', 'engine'] as const) {
      const errors: unknown[] = [];
      const engine = create({ config: config(1), onError: (e: unknown) => errors.push(e) });
      const [first, second] = [engine.scope(context), engine.scope(context)];
      const heard: string[] = [];
      first.subscribe('app.export', () => {
        heard.push('disposer');
        (target === 'scope' ? first : engine).dispose();
      });
      first.subscribe('app.export', () => heard.push('same key'));
      first.subscribe('app.child', () => heard.push('other key'));
      second.subscribe('app.export', () => heard.push('other scope'));
      engine.apply(config(2, { 'app.export': { assign: true } }));
      expect(heard).toEqual(target === 'scope' ? ['disposer', 'other scope'] : ['disposer']);
      expect(errors).toEqual([]);
    }
  });
  test('an error handler that throws neither fails the update nor delays a delivery', () => {
    const surfaced: unknown[] = [];
    // Bun fails a test for any unhandled rejection, so record it instead of raising it.
    const reject = spyOn(Promise, 'reject').mockImplementation((error) => {
      surfaced.push(error);
      return new Promise<never>(() => {});
    });
    const engine = create({
      config: config(1),
      onError: () => {
        throw new Error('handler');
      },
    });
    const scope = engine.scope(context);
    const heard: number[] = [];
    scope.subscribe('app.export', () => {
      throw new Error('listener');
    });
    scope.subscribe('app.export', ({ revision }) => heard.push(revision));
    expect(engine.apply(config(2, { 'app.export': { assign: true } })).ok).toBe(true);
    expect(heard).toEqual([2]);
    reject.mockRestore();
    expect(surfaced.map(String)).toEqual(['Error: handler']);
  });
  test('unsubscribing is idempotent, immediate and independent of equal callbacks', () => {
    const engine = create({ config: config(1) });
    const scope = engine.scope(context);
    let calls = 0;
    const count = () => calls++;
    const stops = [scope.subscribe('app.export', count), scope.subscribe('app.export', count)];
    const late = { stop: () => {} };
    scope.subscribe('app.export', () => late.stop());
    late.stop = scope.subscribe('app.export', () => {
      throw new Error('removed before its turn');
    });
    stops[0]();
    stops[0]();
    engine.apply(config(2, { 'app.export': { assign: true } }));
    expect(calls).toBe(1);
  });
  test('context and time changes notify; disposal stops everything', () => {
    const engine = create({
      config: config(1, {
        'app.export': { assign: true, window: { startMs: 2000 } },
        'app.home': {
          ruleAssignments: [
            { id: 'r', if: { attribute: 'plan', op: 'eq', value: 'pro' }, value: 'modern' },
          ],
        },
      }),
    });
    const scope = engine.scope(context);
    const heard: unknown[] = [];
    const hear = (d: Decision<unknown>) => heard.push(d.value);
    scope.subscribe('app.export', hear);
    scope.subscribe('app.home', hear);
    scope.refreshTime(1999);
    scope.refreshTime(2000);
    scope.updateContext({ ...scope.context, attributes: { plan: 'pro' } });
    expect(heard).toEqual([true, 'modern']);
    scope.dispose();
    scope.dispose();
    engine.apply(config(2));
    expect(heard).toHaveLength(2);
    expect(codeOf(() => scope.evaluate('app.export'))).toBe('disposed');
    expect(scope.getSnapshot('app.export').key).toBe('app.export');
    engine.dispose();
    expect(codeOf(() => engine.scope(context))).toBe('disposed');
  });
});

test('A-11: a feature that waits for configuration is unavailable until it arrives', () => {
  const pay = defineFeatures({
    pay: {
      ...flag,
      default: true,
      purpose: ['operational'],
      authority: { server: 'enforce' },
    },
  });
  const engine = createFeatures({
    definitions: pay,
    project: configured('shop'),
    environment: 'production',
  });
  const scope = engine.scope(context);
  const heard: boolean[] = [];
  scope.subscribe('pay', ({ available }) => heard.push(available));
  expect(scope.evaluate('pay')).toMatchObject({ value: false, reason: 'not-ready', revision: 0 });
  engine.apply(config(1));
  expect(scope.isEnabled('pay')).toBe(true);
  expect(heard).toEqual([true]);
});

test('explain names the deciding step and never includes context values', () => {
  const engine = create({
    config: config(1, {
      'app.export': {
        ruleAssignments: [
          { id: 'plan', if: { attribute: 'plan', op: 'eq', value: 'pro' }, value: true },
          {
            id: 'half',
            rollout: { key: 'k', identity: 'subjectId', percentageBps: 10_000, value: true },
          },
        ],
      },
    }),
  });
  const explained = engine
    .scope({ ...context, subjectId: 'secret-subject', attributes: { plan: 'secret-plan' } })
    .explain('app.export');
  expect(explained.steps.map(({ stage, outcome, id }) => [stage, outcome, id])).toEqual(
    [
      ['expiry', 'pass', undefined],
      ['rule', 'miss', 'plan'],
      ['rule', 'match', 'half'],
      ['rollout', 'match', 'k'],
      ['candidate', 'match', 'rollout'],
    ].filter(([stage]) => stage !== 'expiry' || explained.steps[0].stage === 'expiry') as never,
  );
  expect(explained.contextFields).toContain('attributes.plan');
  expect(JSON.stringify(explained)).not.toContain('secret');
});

test('test helper: isolated engines with forced values', () => {
  const on = createTestFeatures(definitions, { values: { 'app.export': true } });
  const off = createTestFeatures(definitions);
  expect([on.scope.isEnabled('app.child'), off.scope.isEnabled('app.child')]).toEqual([
    true,
    false,
  ]);
});

test('canonical JSON ignores field order', () => {
  expect(canonicalJson({ b: 1, a: [{ d: 1, c: 2 }] })).toBe('{"a":[{"c":2,"d":1}],"b":1}');
});

test('disposed scopes and subscriptions are released', () => {
  const engine = create({ config: config(1) });
  const round = () => {
    for (let i = 0; i < 20_000; i++) {
      const scope = engine.scope({ ...context, subjectId: `u-${i}` });
      scope.subscribe('app.export', () => {})();
      scope.subscribe('app.child', () => {});
      scope.dispose();
    }
    Bun.gc(true);
    return process.memoryUsage().heapUsed;
  };
  round();
  const before = round();
  round();
  expect(round() - before).toBeLessThan(2 * 1024 * 1024);
});

test('A-15: a Boolean-only client import stays within 8 KiB gzip', async () => {
  const bundle = async (name: string) => {
    const built = await Bun.build({
      entrypoints: [`${import.meta.dir}/../../../../benchmarks/gate/fixtures/${name}.ts`],
      minify: true,
      format: 'esm',
      target: 'browser',
    });
    expect(built.success).toBe(true);
    return built.outputs[0].text();
  };
  const [boolean, configured] = await Promise.all([bundle('boolean'), bundle('configured')]);
  expect(gzipSync(boolean, { level: 9 }).length).toBeLessThanOrEqual(8192);
  // Targeting and rollouts are bundled only by a client that accepts configuration.
  expect([boolean, configured].map((code) => code.includes('fnv1a32'))).toEqual([false, true]);
});
