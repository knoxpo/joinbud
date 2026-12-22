import { afterEach, describe, expect, test } from 'bun:test';
import { configured, createFeatures, defineFeatures, type FeatureScope } from '@joinbud/features';
import type { EvaluationContext as OpenFeatureContext } from '@openfeature/core';
import { OpenFeature as Server } from '@openfeature/server-sdk';
import { ProviderEvents, ProviderStatus, OpenFeature as Web } from '@openfeature/web-sdk';
import { createServerProvider } from './server.ts';
import { createWebProvider } from './web.ts';

const flag = { kind: 'boolean', default: false, safeDefault: false } as const;
const definitions = defineFeatures(
  {
    plain: flag,
    killed: flag,
    built: flag,
    enforced: { ...flag, authority: { server: 'enforce' } },
    assigned: flag,
    tenant: { ...flag, authority: { tenant: 'assign' } },
    ruled: flag,
    rolled: flag,
    needs: { ...flag, requires: [{ feature: 'killed', equals: true }] },
    home: {
      kind: 'variant',
      variants: ['classic', 'modern'],
      default: 'modern',
      safeDefault: 'classic',
      variantMetadata: { modern: { requiredCapabilities: ['gpu'] } },
    },
    title: { kind: 'string', default: 'Hello', safeDefault: '' },
    limit: { kind: 'number', default: 10, safeDefault: 0 },
    layout: {
      kind: 'json',
      schema: { type: 'object', properties: { columns: { type: 'number' } } },
      default: { columns: 2 },
      safeDefault: { columns: 1 },
    },
  },
  { attributes: { plan: 'string', since: 'string' } },
);
const envelope = {
  schemaVersion: 1,
  project: 'shop',
  environment: 'production',
  manifestId: 'default',
};
const pro = { attribute: 'plan', op: 'eq', value: 'pro' };
const since = { attribute: 'since', op: 'eq', value: '1970-01-01T00:00:00.000Z' };
const config = (revision: number, features: object = {}) => ({
  ...envelope,
  revision,
  features: {
    killed: { killSwitch: true, assign: true },
    enforced: { enforce: true },
    assigned: { assign: true },
    ruled: {
      ruleAssignments: [
        { id: 'pro', if: pro, value: true },
        { id: 'since', if: since, value: true },
      ],
    },
    rolled: {
      ruleAssignments: [
        {
          id: 'all',
          rollout: { key: 'r1', value: true, percentageBps: 10_000, identity: 'subjectId' },
        },
      ],
    },
    ...features,
  },
});
const create = () => {
  const engine = createFeatures({
    definitions,
    project: configured('shop'),
    environment: 'production',
    config: config(1),
    static: { built: true },
  });
  engine.apply(
    { ...envelope, tenantId: 't-1', revision: 1, features: { tenant: { assign: true } } },
    't-1',
  );
  return engine;
};
/** An engine that also lists the scopes it made. */
const recorded = () => {
  const engine = create();
  const scopes: FeatureScope[] = [];
  const scope: typeof engine.scope = (...given) => {
    const made = engine.scope(...given);
    scopes.push(made as unknown as FeatureScope);
    return made;
  };
  return { engine: { ...engine, scope }, scopes };
};
/** The context function of a host: OpenFeature supplies the subject and attributes only. */
const context = (of: OpenFeatureContext) => {
  if (of.broken) throw new Error('No session');
  return {
    environment: 'production',
    tenantId: 't-1',
    nowMs: 0,
    capabilities: ['gpu'],
    subjectId: of.targetingKey,
    attributes: JSON.parse(JSON.stringify(of)),
  };
};
const user = { targetingKey: 'u-1', plan: 'pro' };

let domains = 0;
const silent = { error() {}, warn() {}, info() {}, debug() {} };
async function web(engine = create(), of: OpenFeatureContext = user) {
  const domain = `test-${domains++}`;
  const provider = createWebProvider({ engine, context });
  await Web.setProviderAndWait(domain, provider, of);
  return { domain, engine, provider, client: Web.getClient(domain).setLogger(silent) };
}
async function server(engine = create()) {
  const domain = `test-${domains++}`;
  await Server.setProviderAndWait(domain, createServerProvider({ engine, context }));
  return { engine, client: Server.getClient(domain).setContext(user).setLogger(silent) };
}
Web.setLogger(silent);
afterEach(async () => {
  await Web.clearProviders();
  await Server.clearProviders();
});

// `await` accepts the synchronous results of the web SDK, whose methods are otherwise the same.
describe.each([
  ['web', web as unknown as typeof server],
  ['server', server],
])('%s SDK', (_, connect) => {
  test('a denial returns the safe value, whatever default the caller gives', async () => {
    const { client } = await connect();
    expect(await client.getBooleanValue('killed', true)).toBe(false);
    const details = await client.getBooleanDetails('killed', true);
    expect(details.reason).toBe('DISABLED');
    expect(details.errorCode).toBeUndefined();
    expect(details.flagMetadata).toStrictEqual({
      status: 'unavailable',
      available: false,
      reason: 'kill-switch',
      source: 'policy',
      revision: 1,
    });
    expect(await client.getBooleanDetails('needs', true)).toMatchObject({
      value: false,
      reason: 'DISABLED',
    });
  });

  test('every kind of value and assignment is reported', async () => {
    const { client } = await connect();
    for (const [key, value, reason] of [
      ['plain', false, 'DEFAULT'],
      ['built', true, 'STATIC'],
      ['enforced', true, 'STATIC'],
      ['assigned', true, 'STATIC'],
      ['tenant', true, 'STATIC'],
      ['ruled', true, 'TARGETING_MATCH'],
      ['rolled', true, 'SPLIT'],
    ] as const)
      expect(await client.getBooleanDetails(key, !value)).toMatchObject({ value, reason });
    expect((await client.getBooleanDetails('ruled', false)).flagMetadata.ruleId).toBe('pro');
    expect(await client.getStringDetails('home', '')).toMatchObject({
      value: 'modern',
      variant: 'modern',
    });
    expect(await client.getStringValue('title', '')).toBe('Hello');
    expect(await client.getNumberValue('limit', 1)).toBe(10);
    expect(await client.getObjectValue('layout', {})).toEqual({ columns: 2 });
  });

  test('an unknown key and a wrong type are errors of the caller', async () => {
    const { client } = await connect();
    for (const key of ['nothing', 'toString'])
      expect(await client.getBooleanDetails(key, true)).toMatchObject({
        value: true,
        errorCode: 'FLAG_NOT_FOUND',
      });
    for (const details of [
      await client.getStringDetails('plain', 'x'),
      await client.getBooleanDetails('home', true),
      await client.getObjectDetails('limit', {}),
      await client.getNumberDetails('layout', 1),
    ])
      expect(details.errorCode).toBe('TYPE_MISMATCH' as typeof details.errorCode);
  });

  test('a disposed engine gives safe values', async () => {
    const { client, engine } = await connect();
    engine.dispose();
    expect(await client.getBooleanDetails('assigned', true)).toMatchObject({
      value: false,
      reason: 'ERROR',
      flagMetadata: { status: 'error', available: false },
    });
  });
});

describe('server provider', () => {
  test('every call disposes its own scope', async () => {
    const { engine, scopes } = recorded();
    const { client } = await server(engine);
    await client.getStringValue('title', '');
    await client.getStringValue('title', '');
    expect(scopes).toHaveLength(2);
    for (const scope of scopes) expect(() => scope.value('title')).toThrow('disposed');
  });

  test('concurrent calls keep their own context', async () => {
    const { client } = await server();
    const plans = Array.from({ length: 50 }, (_, i) => (i % 2 ? 'pro' : 'free'));
    const values = await Promise.all(
      plans.map((plan, i) =>
        client.getBooleanValue('ruled', false, { targetingKey: `u-${i}`, plan }),
      ),
    );
    expect(values).toEqual(plans.map((plan) => plan === 'pro'));
  });

  test('OpenFeature fields do not set trusted ones, and a failing context grants nothing', async () => {
    const { client } = await server();
    const forged = { environment: 'test', tenantId: 't-2', plan: 'free', since: new Date(0) };
    expect(await client.getBooleanValue('tenant', false, forged)).toBe(true);
    expect(await client.getBooleanValue('ruled', false, forged)).toBe(true);
    expect(await client.getBooleanDetails('assigned', true, { broken: true })).toMatchObject({
      value: false,
      reason: 'ERROR',
    });
  });
});

describe('web provider', () => {
  const changes = (client: Awaited<ReturnType<typeof web>>['client']) => {
    const seen: (string[] | undefined)[] = [];
    client.addHandler(ProviderEvents.ConfigurationChanged, (event) => {
      seen.push(event?.flagsChanged);
    });
    return seen;
  };

  test('one event names every decision that a change affected', async () => {
    const { client, engine, domain } = await web();
    const seen = changes(client);
    engine.apply(config(2, { killed: { assign: true }, title: { assign: 'Hi' } }));
    expect(client.getBooleanValue('needs', true)).toBe(false);
    expect(client.getBooleanValue('killed', false)).toBe(true);
    engine.apply(config(3, { killed: { assign: true }, title: { assign: 'Hi' } }));
    await Web.setContext(domain, { targetingKey: 'u-1', plan: 'free' });
    expect(client.getBooleanValue('ruled', true)).toBe(false);
    expect(seen).toEqual([['killed', 'needs', 'title'], ['ruled']]);
  });

  test('a failing context change ends the previous context until a valid one arrives', async () => {
    const { client, domain } = await web();
    const seen = changes(client);
    let failures = 0;
    client.addHandler(ProviderEvents.Error, () => failures++);
    await Web.setContext(domain, { broken: true });
    expect(failures).toBe(1);
    expect(client.providerStatus).toBe(ProviderStatus.ERROR);
    expect(client.getBooleanDetails('ruled', true)).toMatchObject({
      value: false,
      reason: 'ERROR',
    });
    await Web.setContext(domain, user);
    expect(client.providerStatus).toBe(ProviderStatus.READY);
    expect(client.getBooleanValue('ruled', false)).toBe(true);
    const every = Object.keys(definitions.features);
    expect(seen).toEqual([every, every]);
  });

  test('a valid context that follows a failing one at once leaves the provider ready', async () => {
    const { client, domain } = await web();
    await Promise.all([Web.setContext(domain, { broken: true }), Web.setContext(domain, user)]);
    expect(client.providerStatus).toBe(ProviderStatus.READY);
    expect(client.getBooleanValue('ruled', false)).toBe(true);
  });

  test('a failing first context rejects, and grants nothing', async () => {
    const domain = `test-${domains++}`;
    const provider = createWebProvider({ engine: create(), context });
    await expect(Web.setProviderAndWait(domain, provider, { broken: true })).rejects.toThrow(
      'No session',
    );
    const client = Web.getClient(domain).setLogger(silent);
    expect(client.getBooleanValue('assigned', true)).toBe(false);
  });

  test('the SDK announces Ready once and refuses a second domain', async () => {
    const domain = `test-${domains++}`;
    let ready = 0;
    Web.getClient(domain).addHandler(ProviderEvents.Ready, () => ready++);
    const provider = createWebProvider({ engine: create(), context });
    ready = 0;
    await Web.setProviderAndWait(domain, provider, user);
    expect(ready).toBe(1);
    await expect(Web.setProviderAndWait('other', provider)).rejects.toThrow('more than one domain');
  });

  test('closing releases the scope, not the engine, and the provider can be set again', async () => {
    const { engine, scopes } = recorded();
    const { client, domain, provider } = await web(engine);
    const seen = changes(client);
    await provider.onClose?.();
    await Web.clearProviders();
    expect(() => scopes[0].value('title')).toThrow('disposed');
    // After OpenFeature.close() the SDK still reports context changes.
    await provider.onContextChange?.({}, user);
    expect(scopes).toHaveLength(1);
    engine.apply(config(2, { title: { assign: 'Hi' } }));
    expect(seen).toEqual([]);

    await Web.setProviderAndWait(domain, provider, user);
    engine.apply(config(3, { title: { assign: 'Hey' } }));
    expect(client.getStringValue('title', '')).toBe('Hey');
    expect(seen).toEqual([['title']]);
  });
});
