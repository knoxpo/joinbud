import { configured, createFeatures, defineFeatures } from '@joinbud/features';
import { featureModule } from '@joinbud/features/orchestration';
import { useState } from 'react';
import { Action, Arrow, Badge, Choice, Columns, Panel, Result, Switch } from '../kit';

type Version = 'v1' | 'v2' | 'v3';

const parts = [
  ['v1', 'Search v1'],
  ['v2', 'Search v2'],
  ['v3', 'Search v3'],
  ['unavailable', 'Notice that search is off'],
] as const;

/** One visit of a page, on which nothing has been loaded yet. */
function startPage(onLoad: (name: string) => void) {
  const features = createFeatures({
    definitions: defineFeatures({
      'app.search': {
        kind: 'variant',
        variants: ['v1', 'v2', 'v3'],
        default: 'v1',
        safeDefault: 'v1',
      },
    }),
    project: configured('shop'),
    environment: 'production',
  });
  const scope = features.scope({ environment: 'production', nowMs: 0 });
  const load = (name: string) => () => onLoad(name);
  return {
    search: featureModule(scope, 'app.search', {
      variants: { v1: load('v1'), v2: load('v2'), v3: load('v3') },
      unavailable: load('unavailable'),
    }),
    publish(version: Version, killSwitch: boolean) {
      features.apply({
        schemaVersion: 1,
        revision: (features.config?.revision ?? 0) + 1,
        project: 'shop',
        environment: 'production',
        manifestId: 'default',
        features: { 'app.search': { assign: version, killSwitch } },
      });
    },
  };
}

export default function FeaturesModule() {
  const [loaded, setLoaded] = useState<readonly string[]>([]);
  const start = () => {
    const page = startPage((name) => setLoaded((names) => [...names, name]));
    page.publish('v2', false);
    return page;
  };
  const [page, setPage] = useState(start);
  const [version, setVersion] = useState<Version>('v2');
  const [killed, setKilled] = useState(false);
  const [shown, setShown] = useState<string>();
  const decision = page.search.decision();
  const selected = decision.available ? decision.value : 'unavailable';
  const nameOf = (id: unknown) => parts.find(([part]) => part === id)?.[1];

  const publish = (next: Version, off: boolean) => {
    page.publish(next, off);
    setVersion(next);
    setKilled(off);
  };

  return (
    <div className="grid gap-2">
      <Panel title="Project configuration">
        <Choice
          label="Assigned version"
          options={['v1', 'v2', 'v3']}
          value={version}
          onChange={(next) => publish(next, killed)}
        />
        <Switch label="Kill switch" checked={killed} onChange={(off) => publish(version, off)} />
      </Panel>
      <Arrow />
      <Panel
        tone={decision.available ? 'accent' : 'off'}
        title={
          decision.available
            ? `The engine selects ${nameOf(selected)}`
            : 'The engine denies the feature'
        }
        aside={<code className="text-xs">reason: {decision.reason}</code>}
      />
      <Arrow />
      <Columns>
        {parts.map(([id, name]) => (
          <Panel
            key={id}
            title={name}
            tone={loaded.includes(id) ? 'on' : 'idle'}
            dim={!loaded.includes(id)}
            aside={
              loaded.includes(id) ? <Badge tone="on">Loaded once</Badge> : <Badge>Not loaded</Badge>
            }
          />
        ))}
      </Columns>
      <Result
        title={shown ? `On screen: ${nameOf(shown)}` : 'Search has not been opened'}
        aside={
          <span className="flex flex-wrap gap-2">
            <Action onClick={async () => setShown((await page.search.load()).name)}>
              Open search
            </Action>
            <Action
              onClick={() => {
                const next = start();
                next.publish(version, killed);
                setPage(next);
                setLoaded([]);
                setShown(undefined);
              }}
            >
              Reload the page
            </Action>
          </span>
        }
      >
        {shown && shown !== selected
          ? `Now selected: ${nameOf(selected)}. Open search again to follow it.`
          : 'A change of the configuration alone loads nothing.'}
      </Result>
    </div>
  );
}
