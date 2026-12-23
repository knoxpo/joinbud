import { configured, createFeatures, defineFeatures } from '@joinbud/features';
import { choosePreference, listLabs, type Preferences } from '@joinbud/features/labs';
import { useState } from 'react';
import { Action, Badge, Columns, Output, Panel, Result, Switch } from '../kit';

const definitions = defineFeatures({
  'app.search': {
    kind: 'boolean',
    default: false,
    safeDefault: false,
    lifecycle: 'beta',
    visibility: 'client-resolved',
    authority: { user: 'eligible-preference' },
    labs: { label: 'Instant search', description: 'Results while you type.' },
  },
  'app.home': {
    kind: 'variant',
    variants: ['classic', 'modern'],
    default: 'classic',
    safeDefault: 'classic',
    lifecycle: 'preview',
    visibility: 'client-resolved',
    authority: { user: 'eligible-preference' },
    labs: {
      label: 'New home page',
      description: 'The modern layout.',
      optInVariant: 'modern',
      optOutVariant: 'classic',
    },
  },
  'reports.summary': {
    kind: 'boolean',
    default: false,
    safeDefault: false,
    lifecycle: 'alpha',
    purpose: ['experiment'],
    visibility: 'client-resolved',
    authority: { user: 'eligible-preference' },
    labs: { label: 'Report summaries', description: 'A short text above each report.' },
  },
});

const stages = Object.fromEntries(
  Object.entries(definitions.features).map(([key, { lifecycle }]) => [key, lifecycle]),
);

function labsScope(preferences: Preferences, killed: boolean) {
  const features = createFeatures({
    definitions,
    project: configured('shop'),
    environment: 'production',
    config: {
      schemaVersion: 1,
      revision: 1,
      project: 'shop',
      environment: 'production',
      manifestId: 'default',
      features: { 'app.search': { killSwitch: killed } },
    },
  });
  return features.scope(
    { environment: 'production', nowMs: 0, subjectId: 'user-17' },
    { preferences },
  );
}

export default function FeaturesLabs() {
  const [stored, setStored] = useState<Preferences>({});
  const [killed, setKilled] = useState(false);
  const [message, setMessage] = useState('No choice made yet');
  const scope = labsScope(stored, killed);

  const choose = async (key: string, label: string, value: string | boolean) => {
    const result = await choosePreference(scope, key, value, async (next) => setStored(next));
    setMessage(result.ok ? `${label}: choice stored` : `${label}: choice refused, ${result.code}`);
  };

  return (
    <div className="grid gap-3">
      {listLabs(scope).map(({ key, label, description, optIn, optOut, ...entry }) => (
        <Panel
          key={key}
          title={label}
          tone={entry.active ? 'on' : 'idle'}
          aside={
            <Badge tone="info">
              <span className="capitalize">{stages[key]}</span>
            </Badge>
          }
        >
          <Switch
            label={<span className="sr-only">Try {label}</span>}
            note={description}
            checked={entry.preference === optIn}
            onChange={(on) => choose(key, label, (on ? optIn : optOut) as string | boolean)}
          />
          <p className="text-xs">
            In effect: <strong>{String(entry.decision.value)}</strong>, reason{' '}
            <code>{entry.decision.reason}</code>
          </p>
        </Panel>
      ))}
      <Columns>
        <div className="grid content-start gap-3">
          <Panel tone={killed ? 'off' : 'idle'}>
            <Switch
              label="Kill switch"
              note="The project turns instant search off"
              checked={killed}
              onChange={setKilled}
            />
          </Panel>
          <Action
            onClick={() => {
              setStored({});
              setMessage('All choices cleared');
            }}
          >
            Clear choices
          </Action>
        </div>
        <Output label="Stored preferences">{JSON.stringify(stored, null, 2)}</Output>
      </Columns>
      <Result title={message} />
    </div>
  );
}
