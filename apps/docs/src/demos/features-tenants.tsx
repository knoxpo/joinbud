import { configured, createFeatures, defineFeatures, type TenantPolicy } from '@joinbud/features';
import { useState } from 'react';
import { Badge, Choice, Columns, Panel, Switch } from '../kit';

const definitions = defineFeatures({
  'files.publicLinks': {
    kind: 'boolean',
    default: true,
    safeDefault: false,
    authority: { tenant: 'restrict' },
    bootstrap: 'unavailable',
  },
  'files.view': {
    kind: 'variant',
    variants: ['list', 'grid'],
    default: 'list',
    safeDefault: 'list',
    authority: { tenant: 'assign' },
  },
});
const envelope = {
  schemaVersion: 1,
  revision: 1,
  project: 'files',
  environment: 'production',
  manifestId: 'default',
};

const policies = {
  empty: {},
  'no links, grid': { 'files.publicLinks': { deny: true }, 'files.view': { assign: 'grid' } },
} satisfies Record<string, Record<string, TenantPolicy>>;
type Saved = 'not loaded' | keyof typeof policies;

export default function FeaturesTenants() {
  const [killSwitch, setKillSwitch] = useState(false);
  const [saved, setSaved] = useState<Record<'alder' | 'birch', Saved>>({
    alder: 'no links, grid',
    birch: 'empty',
  });
  const features = createFeatures({
    definitions,
    project: configured('files'),
    environment: 'production',
    config: { ...envelope, features: { 'files.publicLinks': { killSwitch } } },
  });
  for (const [tenantId, name] of Object.entries(saved))
    if (name !== 'not loaded')
      features.apply({ ...envelope, tenantId, features: policies[name] }, tenantId);

  return (
    <div className="grid gap-3">
      <Panel title="Project configuration">
        <Switch
          label="Kill switch for files.publicLinks"
          checked={killSwitch}
          onChange={setKillSwitch}
        />
      </Panel>
      <Columns>
        {(['alder', 'birch'] as const).map((tenant) => (
          <Panel key={tenant} title={`Configuration of ${tenant}`}>
            <Choice
              label="Content"
              options={['not loaded', 'empty', 'no links, grid']}
              value={saved[tenant]}
              onChange={(value) => setSaved({ ...saved, [tenant]: value })}
            />
          </Panel>
        ))}
      </Columns>
      <div role="status">
        <Columns count={3}>
          {(['alder', 'birch', undefined] as const).map((tenantId) => {
            const scope = features.scope({
              environment: 'production',
              nowMs: 0,
              ...(tenantId && { tenantId }),
            });
            const links = scope.evaluate('files.publicLinks');
            const view = scope.evaluate('files.view');
            return (
              <Panel
                key={tenantId ?? 'none'}
                title={tenantId ? `Scope of ${tenantId}` : 'Scope without a tenant'}
                tone={links.available ? 'on' : 'off'}
              >
                <div className="grid justify-items-start gap-1 text-xs">
                  <span>Public links</span>
                  <Badge tone={links.available ? 'on' : 'off'}>
                    {links.available ? 'On' : `Off: ${links.reason}`}
                  </Badge>
                  <span className="mt-1">View</span>
                  <Badge tone="info">
                    {view.value}: {view.reason}
                  </Badge>
                </div>
              </Panel>
            );
          })}
        </Columns>
      </div>
    </div>
  );
}
