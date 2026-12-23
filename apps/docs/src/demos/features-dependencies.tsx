import { configured, createFeatures, defineFeatures } from '@joinbud/features';
import { useState } from 'react';
import { Arrow, Badge, Columns, Panel, Result, Switch } from '../kit';

const definitions = defineFeatures({
  'reports.advanced': { kind: 'boolean', default: true, safeDefault: false },
  'ai.engine': { kind: 'boolean', default: true, safeDefault: false },
  'reports.ai': {
    kind: 'boolean',
    default: true,
    safeDefault: false,
    requires: [
      { feature: 'reports.advanced', equals: true },
      { feature: 'ai.engine', equals: true },
    ],
    group: { name: 'report-sidebar', priority: 10 },
  },
  'reports.tips': {
    kind: 'boolean',
    default: true,
    safeDefault: false,
    group: { name: 'report-sidebar', priority: 1 },
  },
});
type Key = keyof typeof definitions.features;

const allOn = {
  'reports.advanced': true,
  'ai.engine': true,
  'reports.ai': true,
  'reports.tips': true,
};

function decide(assigned: Record<Key, boolean>) {
  return createFeatures({
    definitions,
    project: configured('shop'),
    environment: 'production',
    config: {
      schemaVersion: 1,
      revision: 1,
      project: 'shop',
      environment: 'production',
      manifestId: 'default',
      features: Object.fromEntries(
        Object.entries(assigned).map(([key, assign]) => [key, { assign }]),
      ),
    },
  }).scope({ environment: 'production', nowMs: 0 });
}

export default function FeaturesDependencies() {
  const [assigned, setAssigned] = useState<Record<Key, boolean>>(allOn);
  const scope = decide(assigned);
  const feature = (key: Key, name: string, note: string) => {
    const { available, value, reason } = scope.evaluate(key);
    return (
      <Panel
        title={<code>{key}</code>}
        tone={!available ? 'off' : value ? 'on' : 'idle'}
        aside={
          <Badge tone={!available ? 'off' : value ? 'on' : 'idle'}>
            {!available ? `Unavailable: ${reason}` : value ? 'On' : 'Off'}
          </Badge>
        }
      >
        <Switch
          label={name}
          note={note}
          checked={assigned[key]}
          onChange={(on) => setAssigned({ ...assigned, [key]: on })}
        />
      </Panel>
    );
  };
  // The trace names the feature that made the difference.
  const blocked = (key: Key) =>
    scope.explain(key).steps.find(({ outcome }) => outcome === 'deny')?.id;
  const [missing, winner] = [blocked('reports.ai'), blocked('reports.tips')];

  return (
    <div className="grid gap-2">
      <Columns>
        {feature('reports.advanced', 'Advanced reporting', 'Required by AI reporting')}
        {feature('ai.engine', 'AI engine', 'Required by AI reporting')}
      </Columns>
      <Arrow>↓ both must be on</Arrow>
      {feature('reports.ai', 'AI reporting', 'Group report-sidebar, priority 10')}
      <Arrow>↕ at most one of the group</Arrow>
      {feature('reports.tips', 'Report tips', 'Group report-sidebar, priority 1')}
      <Result
        title={
          scope.isEnabled('reports.ai')
            ? 'The sidebar shows AI reporting'
            : scope.isEnabled('reports.tips')
              ? 'The sidebar shows report tips'
              : 'The sidebar is empty'
        }
      >
        {missing
          ? `AI reporting is unavailable, because ${missing} is not on.`
          : winner
            ? `Report tips are unavailable, because ${winner} is active and has the larger priority.`
            : 'No relation denies a feature at the moment.'}
      </Result>
    </div>
  );
}
