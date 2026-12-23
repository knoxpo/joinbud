import { defineFeatures, type FeaturePolicy } from '@joinbud/features';
import { type AdminClient, createAdminClient } from '@joinbud/features-admin';
import { createControlPlane, type Revision } from '@joinbud/features-server/control';
import { createFeaturesHandler } from '@joinbud/features-server/handler';
import { memoryControlStore } from '@joinbud/features-server/memory';
import { useEffect, useRef, useState } from 'react';
import { Badge, Output, Panel, Result, Switch } from '../kit';

const definitions = defineFeatures({
  'checkout.express': {
    kind: 'boolean',
    default: false,
    safeDefault: false,
    purpose: ['release'],
    lifecycle: 'beta',
  },
  'app.home': {
    kind: 'variant',
    variants: ['classic', 'modern'],
    default: 'classic',
    safeDefault: 'classic',
    purpose: ['experiment'],
    lifecycle: 'preview',
  },
  'payments.retry': {
    kind: 'boolean',
    default: false,
    safeDefault: false,
    purpose: ['operational'],
    lifecycle: 'ga',
  },
  'reports.export': {
    kind: 'boolean',
    default: true,
    safeDefault: false,
    purpose: ['product'],
    lifecycle: 'ga',
  },
});
const me = { id: 'olga' };
const scope = { project: 'shop', environment: 'production' };

/** A server with one published revision, and a client whose requests go to it directly. */
async function openShop(log: (request: string) => void): Promise<AdminClient> {
  // One person may do everything here. A real server checks roles and wants a review.
  const control = createControlPlane({
    store: memoryControlStore(),
    authorize: () => true,
    manifest: () => definitions,
    approvals: 0,
  });
  const draft = await control.createDraft(me, scope, {
    'checkout.express': {
      ruleAssignments: [
        {
          id: 'rollout',
          rollout: { key: 'express', identity: 'subjectId', percentageBps: 2_500, value: true },
        },
      ],
    },
    'app.home': { ruleAssignments: [{ id: 'everyone', value: 'modern' }] },
    'payments.retry': { assign: true },
  });
  await control.publish(me, scope, draft.id, 0, 'Start');
  const handle = createFeaturesHandler({ control, authenticate: () => me, basePath: '/api' });
  return createAdminClient({
    baseUrl: 'https://shop.example/api',
    scope,
    async fetch(url, { method = 'GET', headers, body }) {
      // Not a Request, because not every browser lets a page read its body as a stream.
      const request = { url, method, headers: new Headers(headers), body: new Response(body).body };
      const response = await handle(request as Request);
      log(`${method} ${url.slice(url.indexOf('production/') + 11)} → ${response.status}`);
      return response;
    },
  });
}

function statusOf(policy: FeaturePolicy = {}) {
  const rollout = policy.ruleAssignments?.[0]?.rollout;
  if (policy.killSwitch) return <Badge tone="off">Killed</Badge>;
  if (rollout) return <Badge tone="info">{(rollout.percentageBps ?? 0) / 100}% rollout</Badge>;
  if (policy.assign !== undefined) return <Badge tone="on">Assigned</Badge>;
  return policy.ruleAssignments ? <Badge tone="on">Rule</Badge> : <Badge>Default</Badge>;
}

export default function FeaturesConsole() {
  const [client, setClient] = useState<AdminClient>();
  const [revision, setRevision] = useState<Revision>();
  const [requests, setRequests] = useState<readonly string[]>([]);
  const busy = useRef(false);
  useEffect(() => {
    let current = true;
    const log = (request: string) => current && setRequests((all) => [...all, request].slice(-6));
    (async () => {
      const opened = await openShop(log);
      const [newest] = await opened.revisions();
      if (!current) return;
      setClient(opened);
      setRevision(newest);
    })();
    return () => {
      current = false;
    };
  }, []);
  if (!client || !revision) return <p className="min-h-96 text-sm">Opening the shop…</p>;

  const kills = Object.keys(revision.kills).length;
  const features = Object.entries(definitions.features);
  const totals = [
    ['Features', features.length],
    ['Policies', Object.keys(revision.config.features).length],
    ['Killed', kills],
  ];
  const emergency = async (feature: string, killed: boolean) => {
    // A second click before the answer would act on state that is no longer shown.
    if (busy.current) return;
    busy.current = true;
    const reason = killed ? 'Something is wrong' : 'Fixed';
    try {
      setRevision((await client.emergency({ feature, killed, reason })).revision);
    } finally {
      busy.current = false;
    }
  };

  return (
    <div className="grid gap-3">
      <dl className="grid grid-cols-3 gap-2 text-center">
        {totals.map(([name, count]) => (
          <div key={name} className="jb-panel" data-tone="idle">
            <dt className="text-xs text-fd-muted-foreground">{name}</dt>
            <dd className="text-xl font-semibold tabular-nums">{count}</dd>
          </div>
        ))}
      </dl>
      <ul className="grid gap-2">
        {features.map(([key, { kind, lifecycle, purpose }]) => (
          <li key={key}>
            <Panel
              title={<code>{key}</code>}
              tone={revision.kills[key] ? 'off' : 'idle'}
              aside={statusOf(revision.config.features[key] as FeaturePolicy | undefined)}
            >
              <Switch
                label={
                  <span className="text-xs font-normal">
                    Kill switch<span className="sr-only"> for {key}</span>
                  </span>
                }
                note={`${kind}, ${purpose}, ${lifecycle}`}
                checked={!!revision.kills[key]}
                onChange={(killed) => emergency(key, killed)}
              />
            </Panel>
          </li>
        ))}
      </ul>
      <Output label="Requests of the admin client, newest last">{requests.join('\n')}</Output>
      <Result title={`Revision ${revision.revision} is in effect`} />
    </div>
  );
}
