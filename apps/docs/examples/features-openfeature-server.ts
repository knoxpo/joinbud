/** Serve the OpenFeature server SDK from a feature engine, with a trusted context for every call. */
import assert from 'node:assert/strict';
import { configured, createFeatures, defineFeatures } from '@joinbud/features';
import { createServerProvider } from '@joinbud/features-openfeature/server';
import { OpenFeature } from '@openfeature/server-sdk';

// #region engine
const definitions = defineFeatures(
  {
    'shop.express': { kind: 'boolean', default: true, safeDefault: false },
    'shop.invoices': {
      kind: 'boolean',
      default: false,
      safeDefault: false,
      authority: { tenant: 'assign' },
    },
    'shop.pageSize': { kind: 'number', default: 20, safeDefault: 10 },
  },
  { id: 'shop-1', attributes: { plan: 'string' } },
);
const engine = createFeatures({
  definitions,
  project: configured('shop'),
  environment: 'production',
});
// #endregion

// #region provider
// Your own record of who belongs to which tenant.
const tenants = new Map([['u-1', 'north']]);

await OpenFeature.setProviderAndWait(
  createServerProvider({
    engine,
    context: (of) => ({
      environment: 'production',
      nowMs: Date.now(),
      subjectId: of.targetingKey,
      // Looked up, not copied: calling code can put any tenant into the OpenFeature context.
      tenantId: tenants.get(of.targetingKey ?? ''),
      attributes: typeof of.plan === 'string' ? { plan: of.plan } : undefined,
    }),
  }),
);
// #endregion

const envelope = {
  schemaVersion: 1,
  project: 'shop',
  environment: 'production',
  manifestId: definitions.id,
  revision: 1,
};
assert.equal(
  engine.apply({
    ...envelope,
    features: {
      'shop.express': { killSwitch: true },
      'shop.pageSize': {
        ruleAssignments: [
          { id: 'pro', if: { attribute: 'plan', op: 'eq', value: 'pro' }, value: 50 },
        ],
      },
    },
  }).ok,
  true,
);
for (const [tenantId, assign] of [
  ['north', true],
  ['south', false],
] as const)
  assert.equal(
    engine.apply({ ...envelope, tenantId, features: { 'shop.invoices': { assign } } }, tenantId).ok,
    true,
  );

// #region read
const client = OpenFeature.getClient();
const user = { targetingKey: 'u-1', plan: 'pro' };
const pageSize = await client.getNumberValue('shop.pageSize', 10, user);
const express = await client.getBooleanDetails('shop.express', false, user);
console.log(pageSize, express.value, express.reason); // 50 false DISABLED
// #endregion

assert.deepEqual([pageSize, express.value, express.reason], [50, false, 'DISABLED']);
const forged = { ...user, tenantId: 'south' };
assert.equal(await client.getBooleanValue('shop.invoices', false, forged), true);

// #region mistakes
// Mistakes in the calling code have an error code, and the SDK returns the caller's default.
const unknown = await client.getBooleanDetails('shop.expres', false, user);
const wrongType = await client.getStringDetails('shop.pageSize', '', user);
console.log(unknown.errorCode, wrongType.errorCode); // FLAG_NOT_FOUND TYPE_MISMATCH
// #endregion

assert.deepEqual(
  [unknown.errorCode as string, wrongType.errorCode as string],
  ['FLAG_NOT_FOUND', 'TYPE_MISMATCH'],
);
await OpenFeature.close();
engine.dispose();
