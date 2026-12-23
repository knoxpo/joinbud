import { configured, createFeatures, defineFeatures, type FeatureConfig } from '@joinbud/features';
import { type ConnectionStatus, connect } from '@joinbud/features/providers';
import { useEffect, useState } from 'react';
import { Action, Badge, Columns, Panel, Result, Switch, type Tone } from '../kit';

const minute = 60_000;
const definitions = defineFeatures({
  'app.search': { kind: 'boolean', default: false, safeDefault: false },
  'app.drafts': {
    kind: 'boolean',
    default: false,
    safeDefault: false,
    onExpired: 'last-known-good',
  },
});
const tones: Partial<Record<ConnectionStatus['state'], Tone>> = {
  ready: 'on',
  degraded: 'warn',
  stale: 'off',
};

/** A server and a connected client that share a clock, which only the reader moves. */
function simulate(onStatus: () => void) {
  let nowMs = 0;
  let config: FeatureConfig;
  const server = {
    online: true,
    killed: false,
    revision: 0,
    /** Each revision is valid for one hour. */
    publish() {
      config = {
        schemaVersion: 1,
        revision: ++server.revision,
        project: 'shop',
        environment: 'production',
        manifestId: 'default',
        expiresAtMs: nowMs + 60 * minute,
        features: {
          'app.search': { assign: true, killSwitch: server.killed },
          'app.drafts': { assign: true },
        },
      };
    },
  };
  server.publish();
  const features = createFeatures({
    definitions,
    project: configured('shop'),
    environment: 'production',
  });
  const scope = features.scope({ environment: 'production', nowMs });
  const jobs = new Set<{ run: () => void; atMs: number }>();
  const connection = connect(
    features,
    {
      async load() {
        if (!server.online) throw new Error('offline');
        return config;
      },
    },
    {
      pollMs: 10 * minute,
      host: {
        now: () => nowMs,
        random: Math.random,
        schedule(run, delayMs) {
          const job = { run, atMs: nowMs + delayMs };
          jobs.add(job);
          return () => jobs.delete(job);
        },
      },
    },
  );
  connection.subscribe(onStatus);
  return {
    server,
    scope,
    connection,
    minutes: () => nowMs / minute,
    wait() {
      nowMs += 30 * minute;
      server.publish();
      scope.refreshTime(nowMs);
      for (const job of [...jobs]) if (job.atMs <= nowMs && jobs.delete(job)) job.run();
    },
    async dispose() {
      await connection.close();
      features.dispose();
    },
  };
}

export default function FeaturesConnection() {
  const [world, setWorld] = useState<ReturnType<typeof simulate>>();
  const [, render] = useState(0);
  const changed = () => render((count) => count + 1);
  useEffect(() => {
    const next = simulate(() => render((count) => count + 1));
    setWorld(next);
    return () => void next.dispose();
  }, []);
  if (!world) return null;
  const { server, scope, connection } = world;
  const { state, revision, problem } = connection.status;

  return (
    <div className="grid gap-3">
      <Columns>
        <Panel title="Server" aside={<Badge>Revision {server.revision}</Badge>}>
          <Switch
            label="Kill switch for app.search"
            note="Changing it publishes a revision"
            checked={server.killed}
            onChange={(killed) => {
              server.killed = killed;
              server.publish();
              changed();
            }}
          />
          <Switch
            label="Client can reach the server"
            checked={server.online}
            onChange={(online) => {
              server.online = online;
              changed();
            }}
          />
        </Panel>
        <Panel
          title="Client"
          tone={tones[state]}
          aside={<Badge tone={tones[state]}>{state}</Badge>}
          note={`Revision ${revision ?? 'none'}, problem: ${problem?.code ?? 'none'}`}
        >
          {(['app.search', 'app.drafts'] as const).map((key) => {
            const { available, reason } = scope.evaluate(key);
            return (
              <div key={key} className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm">
                  <code>{key}</code>
                  {key === 'app.drafts' && (
                    <span className="block text-xs text-fd-muted-foreground">last-known-good</span>
                  )}
                </span>
                <Badge tone={available ? 'on' : 'off'}>
                  {available ? 'On' : `Unavailable: ${reason}`}
                </Badge>
              </div>
            );
          })}
        </Panel>
      </Columns>
      <Result
        title={`${world.minutes()} minutes have passed`}
        aside={
          <span className="flex flex-wrap gap-2">
            <Action onClick={() => connection.refresh().then(changed)}>Load now</Action>
            <Action
              onClick={() => {
                world.wait();
                changed();
              }}
            >
              Wait 30 minutes
            </Action>
          </span>
        }
      >
        The server publishes every 30 minutes. Each revision is valid for one hour. The client loads
        when time passes, or at once with “Load now”.
      </Result>
    </div>
  );
}
