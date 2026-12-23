import { configured, createFeatures, defineFeatures, type JsonValue } from '@joinbud/features';
import { useState } from 'react';
import { Badge, Choice, Columns, Panel, Result, Switch } from '../kit';

type Variant = 'classic' | 'modern' | 'studio';

const definitions = defineFeatures({
  'app.home': {
    kind: 'variant',
    variants: ['classic', 'modern', 'studio'],
    default: 'classic',
    safeDefault: 'classic',
    authority: { server: 'enforce', tenant: 'assign', user: 'eligible-preference' },
  },
});

/** Sources a reader can set, strongest first, with the reason the engine reports for each. */
const sources = [
  { id: 'enforce', name: 'Project enforces', reason: 'enforced' },
  { id: 'assign', name: 'Project assigns', reason: 'environment' },
  { id: 'tenant', name: 'Tenant assigns', reason: 'tenant' },
  { id: 'user', name: 'User prefers', reason: 'preference' },
  { id: 'rule', name: 'Rule for everyone', reason: 'rule' },
] as const;
type Settings = Record<(typeof sources)[number]['id'], Variant | 'unset'>;

const envelope = {
  schemaVersion: 1,
  revision: 1,
  project: 'shop',
  environment: 'production',
  manifestId: 'default',
};
const given = (key: string, value: Variant | 'unset'): Record<string, JsonValue> =>
  value === 'unset' ? {} : { [key]: value };

function decide(settings: Settings, killSwitch: boolean, tenantDenies: boolean) {
  const features = createFeatures({
    definitions,
    project: configured('shop'),
    environment: 'production',
    config: {
      ...envelope,
      features: {
        'app.home': {
          ...given('enforce', settings.enforce),
          ...given('assign', settings.assign),
          ...(settings.rule === 'unset'
            ? {}
            : { ruleAssignments: [{ id: 'everyone', value: settings.rule }] }),
          killSwitch,
        },
      },
    },
  });
  const tenant = { deny: tenantDenies, ...given('assign', settings.tenant) };
  const applied = features.apply(
    { ...envelope, tenantId: 'acme', features: { 'app.home': tenant } },
    'acme',
  );
  if (!applied.ok) throw new Error(`Tenant configuration refused: ${applied.code}`);
  return features
    .scope(
      { environment: 'production', nowMs: 0, subjectId: 'user-17', tenantId: 'acme' },
      { preferences: given('app.home', settings.user) },
    )
    .evaluate('app.home');
}

export default function FeaturesAuthority() {
  const [settings, setSettings] = useState<Settings>({
    enforce: 'unset',
    assign: 'unset',
    tenant: 'studio',
    user: 'modern',
    rule: 'modern',
  });
  const [killSwitch, setKillSwitch] = useState(false);
  const [tenantDenies, setTenantDenies] = useState(false);
  const decision = decide(settings, killSwitch, tenantDenies);

  return (
    <div className="grid gap-3">
      <Columns>
        <Panel tone={killSwitch ? 'off' : 'idle'}>
          <Switch label="Kill switch" checked={killSwitch} onChange={setKillSwitch} />
        </Panel>
        <Panel tone={tenantDenies ? 'off' : 'idle'}>
          <Switch label="Tenant denies" checked={tenantDenies} onChange={setTenantDenies} />
        </Panel>
      </Columns>
      <ol className="grid gap-2">
        {sources.map(({ id, name, reason }) => {
          const wins = decision.reason === reason;
          return (
            <li key={id}>
              <Panel tone={wins ? 'on' : 'idle'} dim={settings[id] === 'unset'}>
                <div className="relative">
                  <Choice
                    label={name}
                    options={['unset', 'classic', 'modern', 'studio']}
                    value={settings[id]}
                    onChange={(value) => setSettings({ ...settings, [id]: value })}
                  />
                  <span className="-top-1.5 absolute end-0 flex">
                    {wins ? (
                      <Badge tone="on">Decides</Badge>
                    ) : (
                      settings[id] !== 'unset' && (
                        <Badge>{decision.available ? 'Outranked' : 'Denied'}</Badge>
                      )
                    )}
                  </span>
                </div>
              </Panel>
            </li>
          );
        })}
        <li>
          <Panel
            title="Default in the definition: classic"
            tone={decision.reason === 'default' ? 'on' : 'idle'}
            aside={decision.reason === 'default' && <Badge tone="on">Decides</Badge>}
          />
        </li>
      </ol>
      <Result
        title={
          decision.available
            ? `app.home is ${decision.value}`
            : `app.home is unavailable, so code reads the safe default ${decision.value}`
        }
        tone={decision.available ? 'on' : 'off'}
        aside={<code className="text-xs">reason: {decision.reason}</code>}
      />
    </div>
  );
}
