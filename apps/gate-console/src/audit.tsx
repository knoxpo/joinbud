// Who changed what and when, in one environment or in a whole project.
import type { AuditEntry } from '@joinbud/gate-server/control';
import { useInject } from '@joinbud/react';
import { RouterLink, useRoute } from '@joinbud/react/router';
import { Button } from '@joinbud/ui/button';
import { Card } from '@joinbud/ui/card';
import { DateTime } from '@joinbud/ui/date-time';
import { Choice } from '@joinbud/ui/form-fields';
import {
  Actions,
  Disclosure,
  FieldGrid,
  List,
  ListItem,
  Muted,
  PageHeader,
} from '@joinbud/ui/page';
import { Suggest } from '@joinbud/ui/suggest';
import { DownloadIcon, ScrollTextIcon, ShieldCheckIcon } from 'lucide-react';
import { type SubmitEvent, useState } from 'react';
import { Session, useLoad } from './api.ts';
import { toCsv } from './csv.ts';
import { download, Nothing, Problem, Show, useAction } from './kit.tsx';
import { sayMembers } from './members.tsx';
import { WithProject } from './overview.tsx';
import { readTime, time } from './policy.ts';
import { useDefinitions } from './project.tsx';
import { scopeHref, useScope } from './scope.tsx';
import { controlActions, memberFailures, placeName, SHARED, sayAction } from './words.ts';

/** What only this server records. */
interface Members {
  readonly segment?: string;
  readonly experiment?: string;
  readonly pipeline?: string;
  readonly healthy?: boolean;
  readonly guarded?: boolean;
  readonly count?: number;
  readonly added?: number;
  readonly removed?: number;
  /** Everybody whose changes were applied together. */
  readonly senders?: readonly string[];
}
type Entry = AuditEntry & Members & { readonly id: number };
interface Page {
  readonly entries: readonly Entry[];
  /** Where the next page starts. The server also stops after looking at many entries. */
  readonly next: number | null;
}
type Filters = Readonly<Record<string, string>>;

const sayPeople = (count: number) => (count === 1 ? '1 person' : `${count} people`);
const sayEntry = (entry: Entry) =>
  [
    sayAction(entry.action),
    entry.feature,
    entry.segment,
    entry.experiment,
    entry.draftId?.slice(0, 8),
    entry.rollbackOf && `to revision ${entry.rollbackOf}`,
    entry.pipeline && `with ${entry.pipeline}`,
    entry.healthy !== undefined && (entry.healthy ? 'as healthy' : 'as unhealthy'),
    entry.guarded !== undefined && (entry.guarded ? 'to yes' : 'to no'),
  ]
    .filter(Boolean)
    .join(' ');

const featuresOf = (entry: AuditEntry) =>
  entry.feature ? [entry.feature] : (entry.changes ?? []).map(({ feature }) => feature);

const columns = [
  ...['Time', 'Person', 'Action', 'Features', 'Environment', 'Tenant', 'Reason', 'Outcome'],
  ...['Revision', 'Change request', 'Position', 'Hash'],
  ...['Segment', 'Experiment', 'Members', 'Added', 'Removed', 'Pipeline'],
];
const row = (entry: Entry) => [
  new Date(entry.atMs).toISOString(),
  entry.actor,
  entry.action,
  featuresOf(entry).join(' '),
  entry.scope.environment,
  entry.scope.tenantId,
  entry.reason,
  entry.outcome,
  entry.revision,
  entry.draftId,
  entry.seq,
  entry.hash,
  entry.segment,
  entry.experiment,
  entry.count,
  entry.added,
  entry.removed,
  entry.pipeline,
];

function useAudit(project: string, filters: Filters) {
  const session = useInject(Session);
  return (before?: number | null) =>
    session.send<Page>(
      'GET',
      `/admin/projects/${encodeURIComponent(project)}/audit?${new URLSearchParams({
        ...filters,
        ...(before ? { before: String(before) } : {}),
      })}`,
    );
}

function Entries({
  project,
  filters,
  version,
  places,
}: {
  project: string;
  filters: Filters;
  version: string;
  places: boolean;
}) {
  const read = useAudit(project, filters);
  const loaded = useLoad(`audit ${version}`, () => read());
  const [older, setOlder] = useState<Page>();
  const { busy, error, run } = useAction();
  return (
    <Show loaded={loaded}>
      {(first) => {
        const list = [...first.entries, ...(older?.entries ?? [])];
        const next = (older ?? first).next;
        return (
          <>
            {list.length === 0 ? (
              <Nothing icon={<ScrollTextIcon />} title="Nothing here">
                {next === null
                  ? 'No entry matches, or nothing happened yet where you may read the log.'
                  : 'No recent entry matches. Look further back.'}
              </Nothing>
            ) : (
              <Card data-flush className="py-0">
                <List ordered aria-label="Audit log">
                  {list.map((entry) => (
                    <ListItem key={entry.id} className="gap-0.5 text-sm">
                      <p>
                        <strong>{entry.actor}</strong> {sayEntry(entry)}
                        {entry.revision && `, revision ${entry.revision}`}
                        {entry.outcome === 'failed' && (
                          <span className="text-destructive"> It failed.</span>
                        )}
                      </p>
                      {entry.reason && (
                        <p>{(entry.segment && memberFailures[entry.reason]) ?? entry.reason}</p>
                      )}
                      {entry.count !== undefined && entry.segment === undefined && (
                        <p>{sayPeople(entry.count)}</p>
                      )}
                      {entry.count !== undefined && entry.segment !== undefined && (
                        <p>
                          {sayMembers(entry.count)}, {entry.added} added and {entry.removed} removed
                          {entry.senders && `, sent by ${entry.senders.join(' and ')}`}
                        </p>
                      )}
                      <Muted>
                        {places && (
                          <>
                            <RouterLink
                              className="underline-offset-4 hover:underline"
                              href={scopeHref(
                                {
                                  project,
                                  environment: entry.scope.environment,
                                  tenant: entry.scope.tenantId,
                                },
                                'history',
                              )}
                            >
                              {[entry.scope.tenantId, placeName(entry.scope.environment)]
                                .filter(Boolean)
                                .join(' in ')}
                            </RouterLink>
                            {' · '}
                          </>
                        )}
                        {entry.seq}.{' '}
                        <time dateTime={new Date(entry.atMs).toISOString()}>
                          {time(entry.atMs)}
                        </time>
                        {!entry.feature && featuresOf(entry).length > 0 && (
                          <> · {featuresOf(entry).join(', ')}</>
                        )}
                      </Muted>
                    </ListItem>
                  ))}
                </List>
              </Card>
            )}
            <Problem error={error} />
            {next !== null && (
              <Button
                variant="outline"
                className="self-start"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    const page = await read(next);
                    setOlder({ ...page, entries: [...(older?.entries ?? []), ...page.entries] });
                  })
                }
              >
                Show older
              </Button>
            )}
          </>
        );
      }}
    </Show>
  );
}

/** Everything that fits the filters, however many pages that is. */
function Exports({ project, name, filters }: { project: string; name: string; filters: Filters }) {
  const read = useAudit(project, filters);
  const { busy, error, run } = useAction();
  const save = (format: 'csv' | 'json') =>
    run(async () => {
      const entries: Entry[] = [];
      let next: number | null | undefined;
      do {
        const page = await read(next);
        entries.push(...page.entries);
        next = page.next;
      } while (next !== null);
      if (format === 'csv')
        download(`${name}-audit.csv`, toCsv([columns, ...entries.map(row)]), 'text/csv');
      else
        download(`${name}-audit.json`, `${JSON.stringify(entries, null, 2)}\n`, 'application/json');
    });
  return (
    <>
      <Actions>
        <Button variant="outline" size="sm" disabled={busy} onClick={() => save('csv')}>
          <DownloadIcon />
          Export CSV
        </Button>
        <Button variant="outline" size="sm" disabled={busy} onClick={() => save('json')}>
          <DownloadIcon />
          Export JSON
        </Button>
      </Actions>
      <Problem error={error} />
    </>
  );
}

function Log({
  project,
  name,
  place = {},
  environments,
  tenants = [],
  features,
  version = '',
}: {
  project: string;
  /** Start of the names of files. */
  name: string;
  /** Filters that nobody can change. */
  place?: Filters;
  /** To choose from, in the log of a project. */
  environments?: readonly (string | readonly [string, string])[];
  tenants?: readonly string[];
  features: readonly string[];
  /** Another one loads the entries again. */
  version?: string;
}) {
  const [chosen, setChosen] = useState<Filters>({});
  const [form, setForm] = useState(0);
  const { error, run } = useAction();
  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void run(async () => {
      const read = (name: string) => String(data.get(name) ?? '').trim();
      const at = (name: string) => String(readTime(read(name), []) ?? '');
      const all = {
        ...Object.fromEntries(
          ['actor', 'action', 'feature', 'environment', 'tenant'].map((key) => [key, read(key)]),
        ),
        ...{ since: at('since'), until: at('until') },
      };
      setChosen(Object.fromEntries(Object.entries(all).filter(([, value]) => value)));
    });
  };
  const filters = { ...chosen, ...place };
  const count = Object.keys(chosen).length;
  const all = JSON.stringify([filters, version]);
  return (
    <>
      <Disclosure title={count ? `Filter (${count})` : 'Filter'}>
        <form key={form} onSubmit={submit} className="flex flex-col gap-4">
          <FieldGrid>
            <Suggest name="actor" label="Person or key" />
            <Choice
              name="action"
              label="What"
              defaultValue=""
              options={[['', 'Everything'], ...controlActions]}
            />
            <Suggest name="feature" label="Feature" known={features} />
            {environments && (
              <Choice
                name="environment"
                label="Environment"
                defaultValue=""
                options={[['', 'All'], ...environments]}
              />
            )}
            {tenants.length > 0 && (
              <Choice
                name="tenant"
                label="Tenant"
                defaultValue=""
                options={[['', 'All'], ...tenants]}
              />
            )}
            <DateTime name="since" label="From" />
            <DateTime name="until" label="Until" />
          </FieldGrid>
          <Problem error={error} />
          <Actions>
            <Button type="submit">Show</Button>
            <Button
              variant="outline"
              onClick={() => {
                setChosen({});
                setForm(form + 1);
              }}
            >
              Clear
            </Button>
          </Actions>
        </form>
      </Disclosure>
      <Exports key={`export ${all}`} {...{ project, name, filters }} />
      <Entries
        key={all}
        {...{ project, filters }}
        version={all}
        places={environments !== undefined}
      />
    </>
  );
}

export function Audit() {
  const { client, can, newest, project, environment, tenant, manifest } = useScope();
  const allowed = can('audit');
  const [result, setResult] = useState<string>();
  const { busy, error, run } = useAction();
  const verify = () =>
    run(async () => {
      const check = await client.verifyAudit();
      setResult(
        check.ok
          ? `All ${check.length} entries are intact. Hash of the last one: ${check.hash}`
          : `The log was changed. Entry ${check.seq} is missing or does not match.`,
      );
    });
  return (
    <>
      <PageHeader
        actions={
          allowed && (
            <Button variant="outline" disabled={busy} onClick={verify}>
              <ShieldCheckIcon />
              Verify the log
            </Button>
          )
        }
      >
        Audit log
      </PageHeader>
      <Problem error={error} />
      <p role="status" className="font-mono text-xs empty:hidden">
        {result}
      </p>
      {allowed ? (
        <Log
          project={project}
          name={[project, environment, tenant].filter(Boolean).join('-')}
          place={{ environment, tenant: tenant ?? '' }}
          features={Object.keys(manifest.features)}
          version={String(newest?.revision)}
        />
      ) : (
        <p>You do not have permission to read the audit log.</p>
      )}
    </>
  );
}

export function ProjectAudit() {
  const name = useRoute().match.params.project ?? '';
  const { loaded } = useDefinitions(name);
  return (
    <>
      <PageHeader description="Every environment and tenant whose log you may read, the newest first.">
        Audit log
      </PageHeader>
      <WithProject>
        {({ environments, tenants, sharedSegments }) => (
          <Log
            key={name}
            project={name}
            name={name}
            environments={[
              ...environments.map((one) => one.name),
              ...(sharedSegments ? [[SHARED, 'Shared segments'] as const] : []),
            ]}
            tenants={tenants}
            features={Object.keys(loaded.value?.definitions.features ?? {})}
          />
        )}
      </WithProject>
    </>
  );
}
