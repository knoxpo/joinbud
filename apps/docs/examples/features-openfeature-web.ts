/** Serve the OpenFeature web SDK from a feature engine, with a kill switch and a change of user. */
import assert from 'node:assert/strict';
import { configured, createFeatures, defineFeatures } from '@joinbud/features';
import { createWebProvider } from '@joinbud/features-openfeature/web';
import { OpenFeature, ProviderEvents } from '@openfeature/web-sdk';

// #region engine
const definitions = defineFeatures(
  {
    'shop.express': { kind: 'boolean', default: true, safeDefault: false },
    'shop.home': {
      kind: 'variant',
      variants: ['classic', 'modern'],
      default: 'classic',
      safeDefault: 'classic',
    },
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
const provider = createWebProvider({
  engine,
  // Only what this function returns reaches the engine.
  context: (of) => ({
    environment: 'production',
    nowMs: Date.now(),
    subjectId: of.targetingKey,
    attributes: typeof of.plan === 'string' ? { plan: of.plan } : undefined,
  }),
});
await OpenFeature.setProviderAndWait(provider, { targetingKey: 'u-1', plan: 'free' });
// #endregion

// #region read
const client = OpenFeature.getClient();
const express = client.getBooleanValue('shop.express', false);
const home = client.getStringValue('shop.home', 'classic'); // a variant is a string flag
// #endregion
assert.deepEqual([express, home], [true, 'classic']);

// #region changes
const changed: string[] = [];
client.addHandler(ProviderEvents.ConfigurationChanged, (event) => {
  changed.push(...(event?.flagsChanged ?? []));
});

engine.apply({
  schemaVersion: 1,
  project: 'shop',
  environment: 'production',
  manifestId: definitions.id,
  revision: 1,
  features: {
    'shop.express': { killSwitch: true },
    'shop.home': {
      ruleAssignments: [
        { id: 'pro', if: { attribute: 'plan', op: 'eq', value: 'pro' }, value: 'modern' },
      ],
    },
  },
});
// #endregion
assert.deepEqual(changed, ['shop.express']);

// #region denied
// The caller's default is true, but the kill switch decides.
const details = client.getBooleanDetails('shop.express', true);
console.log(details.value, details.reason, details.errorCode); // false DISABLED undefined
// #endregion
assert.deepEqual(
  [details.value, details.reason, details.errorCode],
  [false, 'DISABLED', undefined],
);
assert.equal(details.flagMetadata.reason, 'kill-switch');

// #region user
// After a sign-in or a change of plan.
await OpenFeature.setContext({ targetingKey: 'u-1', plan: 'pro' });
// #endregion
assert.equal(client.getStringValue('shop.home', 'classic'), 'modern');
assert.deepEqual(changed, ['shop.express', 'shop.home']);

// #region end
await OpenFeature.close(); // releases the scope of the provider
engine.dispose(); // the engine is yours
// #endregion
