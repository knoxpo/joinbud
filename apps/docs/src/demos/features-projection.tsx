import { configured, createFeatures, defineFeatures, type FeatureConfig } from '@joinbud/features';
import { clientConfig, projectFeatures } from '@joinbud/features-server';
import { useState } from 'react';
import { Arrow, Choice, Columns, Output, Panel, Result } from '../kit';

const visibilities = ['server-only', 'server-resolved', 'client-resolved'] as const;
type Visibility = (typeof visibilities)[number];

const config: FeatureConfig = {
  schemaVersion: 1,
  revision: 1,
  project: 'shop',
  environment: 'production',
  manifestId: 'default',
  features: {
    'checkout.express': {
      ruleAssignments: [
        { id: 'pro', if: { attribute: 'plan', op: 'eq', value: 'pro' }, value: true },
      ],
    },
  },
};

const outcome: Record<Visibility, string> = {
  'server-only': 'The browser learns nothing about this feature',
  'server-resolved': 'The browser gets the decision for this user',
  'client-resolved': 'The browser gets the decision and may get the rules',
};

export default function FeaturesProjection() {
  const [visibility, setVisibility] = useState<Visibility>('server-resolved');
  const [plan, setPlan] = useState<'free' | 'pro'>('pro');
  const definitions = defineFeatures(
    { 'checkout.express': { kind: 'boolean', default: false, safeDefault: false, visibility } },
    { attributes: { plan: 'string' } },
  );
  const scope = createFeatures({
    definitions,
    project: configured('shop'),
    environment: 'production',
    config,
  }).scope({ environment: 'production', nowMs: 0, attributes: { plan } }, { pinned: true });

  return (
    <div className="grid gap-2">
      <Panel title="On the server: checkout.express">
        <Choice
          label="visibility in the definition"
          options={visibilities}
          value={visibility}
          onChange={setVisibility}
        />
        <Choice
          label="Plan of the user who asks for the page"
          options={['free', 'pro']}
          value={plan}
          onChange={setPlan}
        />
        <p className="text-sm">
          The server decides <strong>{String(scope.value('checkout.express'))}</strong>
        </p>
      </Panel>
      <Arrow />
      <Columns>
        <Output label="decisions of projectFeatures(scope)">
          {JSON.stringify(projectFeatures(scope).decisions, null, 2)}
        </Output>
        <Output label="features of clientConfig(definitions, config)">
          {JSON.stringify(clientConfig(definitions, config).features, null, 2)}
        </Output>
      </Columns>
      <Result title={outcome[visibility]}>
        The projection belongs to one user. The client configuration is the same for every user.
      </Result>
    </div>
  );
}
