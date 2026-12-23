import { describe, expect, test } from 'bun:test';
import { configured, createFeatures, defineFeatures } from '@joinbud/gate';
import { hydrateFeatures } from '@joinbud/gate/hydration';
import { clientConfig, projectFeatures, serializeForHtml } from './index.js';

const flag = { kind: 'boolean', default: false, safeDefault: false } as const;
const definitions = defineFeatures({
  banner: {
    kind: 'string',
    default: '',
    safeDefault: '',
    visibility: 'client-resolved',
  },
  billing: { ...flag, visibility: 'server-resolved', authority: { tenant: 'restrict' } },
  fraud: { ...flag, visibility: 'server-only' },
  unmarked: flag,
});
const config = (revision: number, features: object = {}, extra: object = {}) => ({
  schemaVersion: 1,
  project: 'shop',
  environment: 'production',
  manifestId: 'default',
  revision,
  features,
  ...extra,
});
const on = { assign: true };
const create = (initial: object) =>
  createFeatures({
    definitions,
    project: configured('shop'),
    environment: 'production',
    config: initial,
  });
const context = { environment: 'production', nowMs: 5, subjectId: 'secret-subject' };
const options = { environment: 'production', audience: 's1' };

describe('A-10: projections', () => {
  test('contain public values only, of one revision', () => {
    const engine = create(config(1, { billing: on, fraud: on, unmarked: on }));
    const scope = engine.scope(context, { pinned: true });
    engine.apply(config(2, { billing: { killSwitch: true } }));
    const projection = projectFeatures(scope, { audience: 's1' });
    expect(projection).toEqual({
      format: 'joinbud-gate-projection',
      schemaVersion: 1,
      manifestId: 'default',
      environment: 'production',
      revision: 1,
      nowMs: 5,
      audience: 's1',
      decisions: {
        banner: { value: '', status: 'resolved' },
        billing: { value: true, status: 'resolved' },
      },
    });
    for (const key of ['fraud', 'unmarked', 'toString'] as 'fraud'[])
      expect(() => projectFeatures(scope, { keys: [key] })).toThrow('not public');
  });
  test('cannot end the script element, and survive the round trip', () => {
    const text = '</script><!--&\u2028';
    const engine = create(config(1, { banner: { assign: text } }));
    const html = serializeForHtml(projectFeatures(engine.scope(context)));
    expect(html).not.toMatch(/[<>&\u2028]/);
    const client = hydrateFeatures(definitions, JSON.parse(html), { environment: 'production' });
    expect(client.value('banner')).toBe(text);
  });
  test('interleaved requests of different tenants never mix', async () => {
    const engine = create(config(1, { billing: on }));
    engine.apply(config(1, { billing: { deny: true } }, { tenantId: 'a' }), 'a');
    const request = async (i: number) => {
      const tenantId = i % 2 ? 'a' : 'b';
      const scope = engine.scope({ ...context, tenantId }, { pinned: true });
      await new Promise((resolve) => setTimeout(resolve, i % 5));
      const { decisions } = projectFeatures(scope);
      scope.dispose();
      return decisions.billing.value === (tenantId === 'b');
    };
    expect(await Promise.all(Array.from({ length: 200 }, (_, i) => request(i)))).toEqual(
      Array(200).fill(true),
    );
  });
  test('client configuration drops private policies and refuses private dependencies', () => {
    const { manifest } = create(config(1));
    const full = config(3, { banner: { assign: 'x' }, billing: on, fraud: on });
    expect(clientConfig(manifest, full as never)).toEqual(
      config(3, { banner: { assign: 'x' } }) as never,
    );
    const plan = { attribute: 'environment', op: 'exists' };
    const segments = {
      inner: { if: plan },
      outer: { description: 'Our best customers', if: { not: { segment: 'inner' } } },
      secret: { identity: 'subjectId', members: ['u1'] },
    };
    const rule = (segment: string) => ({
      ruleAssignments: [{ id: 'r', if: { segment }, value: segment === 'outer' ? 'x' : true }],
    });
    const policies = { banner: rule('outer'), billing: rule('secret') };
    const second = { schemaVersion: 2, segments };
    expect(clientConfig(manifest, config(4, policies, second) as never)).toEqual(
      config(
        4,
        { banner: rule('outer') },
        {
          schemaVersion: 2,
          segments: { inner: { if: plan }, outer: { if: { not: { segment: 'inner' } } } },
        },
      ) as never,
    );
    expect(clientConfig(manifest, config(5, { billing: rule('secret') }, second) as never)).toEqual(
      config(5) as never,
    );
    expect(() =>
      clientConfig(manifest, config(6, { banner: rule('secret') }, second) as never),
    ).toThrow('uses the list "secret"');
    const leaky = defineFeatures({
      secret: flag,
      shown: {
        ...flag,
        visibility: 'client-resolved',
        requires: [{ feature: 'secret', equals: true }],
      },
    });
    expect(() => clientConfig(leaky, config(1) as never)).toThrow('depends on "secret"');
  });
});

describe('A-10: hydration', () => {
  const projection = (revision: number, extra: object = {}) => {
    const engine = create(config(revision, { banner: { assign: `r${revision}` }, billing: on }));
    return {
      ...projectFeatures(engine.scope(context), { audience: 's1' }),
      ...extra,
    };
  };
  test('refuses projections made for something else', () => {
    const wrong = [
      { audience: 's2' },
      { audience: undefined },
      { environment: 'staging' },
      { manifestId: 'other' },
      { schemaVersion: 2 },
      { extra: 1 },
      { decisions: { banner: { value: 1, status: 'resolved' } } },
      { decisions: { nope: { value: 1, status: 'resolved' } } },
    ];
    for (const extra of wrong)
      expect(() => hydrateFeatures(definitions, projection(1, extra), options)).toThrow(
        'Invalid feature projection',
      );
  });
  test('starts from the server, keeps identity, and never goes back', () => {
    const client = hydrateFeatures(definitions, projection(2), options);
    const heard: unknown[] = [];
    client.subscribe('banner', ({ value }) => heard.push(value));
    const held = client.getSnapshot('billing');
    expect([client.value('banner'), client.isEnabled('billing')]).toEqual(['r2', true]);
    expect(client.update(projection(1))).toBe(false);
    expect(client.update(projection(3))).toBe(true);
    expect(heard).toEqual(['r3']);
    expect(client.getSnapshot('billing')).toBe(held);
    // A client cannot decide what the server did not send.
    expect(client.getSnapshot('fraud')).toMatchObject({ available: false, reason: 'not-ready' });
  });
  test('orders projections by revision first and refuses another tenant', () => {
    const client = hydrateFeatures(definitions, projection(2), options);
    expect(client.update(projection(2, { nowMs: 4 }))).toBe(false);
    // Another server's clock may be behind; its revision still counts.
    expect(client.update(projection(3, { nowMs: 1 }))).toBe(true);
    const tenant = { tenantId: 'a', tenantRevision: 9 };
    expect(() => client.update(projection(4, tenant))).toThrow('Invalid feature projection');
    const forTenant = { ...options, tenantId: 'a' };
    expect(() => hydrateFeatures(definitions, projection(1), forTenant)).toThrow('Invalid');
    const own = hydrateFeatures(definitions, projection(2, tenant), forTenant);
    expect(own.update(projection(3, { ...tenant, tenantRevision: 8 }))).toBe(false);
    expect(own.update(projection(2, { tenantId: 'a', nowMs: 6 }))).toBe(false);
    expect(own.update(projection(3, { tenantId: 'a' }))).toBe(true);
  });
  test('listeners of followed features see a whole commit', () => {
    const grouped = defineFeatures({
      high: { ...flag, visibility: 'client-resolved', group: { name: 'g', priority: 2 } },
      low: { ...flag, visibility: 'client-resolved', group: { name: 'g', priority: 1 } },
    });
    const engine = createFeatures({
      definitions: grouped,
      project: configured('shop'),
      environment: 'production',
      config: config(1, { low: on }),
    });
    const scope = engine.scope(context);
    const client = hydrateFeatures(grouped, projectFeatures(scope), { environment: 'production' });
    client.follow(scope);
    const seen: boolean[][] = [];
    for (const key of ['high', 'low'] as const)
      client.subscribe(key, () => seen.push([client.isEnabled('high'), client.isEnabled('low')]));
    engine.apply(config(2, { low: on, high: on }));
    expect(seen).toEqual([
      [true, false],
      [true, false],
    ]);
  });
  test('an older tenant revision stays refused after a projection without one', () => {
    const forTenant = { ...options, tenantId: 'a' };
    const at = (revision: number, tenantRevision?: number) =>
      projection(revision, {
        tenantId: 'a',
        ...(tenantRevision === undefined ? {} : { tenantRevision }),
      });
    const client = hydrateFeatures(definitions, at(2, 5), forTenant);
    expect([client.update(at(3)), client.update(at(3, 4))]).toEqual([true, false]);
    expect(client.update(at(3, 5))).toBe(true);
  });
  test('an unavailable feature has its safe default, whatever the projection says', () => {
    const forged = projection(1, { decisions: { banner: { value: 'on', status: 'unavailable' } } });
    const client = hydrateFeatures(definitions, forged, options);
    expect(client.value('banner')).toBe(definitions.features.banner.safeDefault);
  });
  test('an empty tenant or audience counts as absent on both sides', () => {
    const scope = create(config(1)).scope({ ...context, tenantId: '' });
    const made = projectFeatures(scope, { audience: '' });
    const client = hydrateFeatures(definitions, made, { ...options, tenantId: '', audience: '' });
    expect(client.evaluate('banner').revision).toBe(1);
  });
  test('followed features never lag behind the scope, also when following stops', () => {
    const engine = create(config(1, { banner: { assign: 'one' } }));
    const scope = engine.scope(context);
    const client = hydrateFeatures(definitions, projection(1), options);
    const seen: unknown[] = [];
    let stop = () => {};
    // Subscribed before the client is, so it runs first.
    scope.subscribe('banner', () => {
      seen.push(client.value('banner'));
      stop();
    });
    stop = client.follow(scope);
    engine.apply(config(2, { banner: { assign: 'two' } }));
    expect([seen, client.value('banner')]).toEqual([['two'], 'two']);
  });
  test('an earlier stop function does not end a later follow', () => {
    const engine = create(config(1));
    const scope = engine.scope(context);
    const client = hydrateFeatures(definitions, projection(1), options);
    const first = client.follow(scope);
    client.follow(scope);
    first();
    engine.apply(config(2));
    expect(client.evaluate('banner').revision).toBe(2);
  });
  test('following a disposed scope changes nothing', () => {
    const client = hydrateFeatures(definitions, projection(1), options);
    const gone = create(config(1)).scope(context);
    gone.dispose();
    expect(() => client.follow(gone)).toThrow('disposed');
    client.update(projection(2));
    expect(client.value('banner')).toBe('r2');
    const local = create(config(5, { banner: { assign: 'local' } }));
    client.follow(local.scope(context));
    expect(() => client.follow(gone)).toThrow('disposed');
    local.apply(config(6, { banner: { assign: 'newer' } }));
    expect(client.value('banner')).toBe('newer');
    expect(client.evaluate('banner').revision).toBe(6);
  });
  test('an empty projection still names its revision', () => {
    const engine = create(config(7));
    expect(projectFeatures(engine.scope(context), { keys: [] }).revision).toBe(7);
  });
  test('after following a local scope, only client-resolved features leave the server', () => {
    const client = hydrateFeatures(definitions, projection(1), options);
    const local = create(config(9, { banner: { assign: 'local' }, billing: { assign: false } }));
    const heard: unknown[] = [];
    client.subscribe('banner', ({ value }) => heard.push(value));
    const stop = client.follow(local.scope(context));
    expect([client.value('banner'), client.isEnabled('billing')]).toEqual(['local', true]);
    client.update(projection(2));
    expect(client.value('banner')).toBe('local');
    local.apply(config(10, { banner: { assign: 'newer' } }));
    stop();
    local.apply(config(11, { banner: { assign: 'ignored' } }));
    expect(heard).toEqual(['local', 'newer']);
    client.dispose();
    expect(() => client.update(projection(3))).toThrow('disposed');
  });
});
