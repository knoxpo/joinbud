// Who changed what and when, in one environment or in a whole project.
import { useInject } from '@joinbud/react';
import { RouterLink, useRoute } from '@joinbud/react/router';
import { Button } from '@joinbud/ui/button';
import { type FilterField, Filters, type FilterValues } from '@joinbud/ui/filters';
import { HoverCard } from '@joinbud/ui/hover-card';
import { Actions, Facts, PageHeader } from '@joinbud/ui/page';
import { Timeline } from '@joinbud/ui/timeline';
import {
  ActivityIcon,
  ArchiveIcon,
  Building2Icon,
  CalendarClockIcon,
  CalendarIcon,
  CalendarXIcon,
  CircleCheckIcon,
  ContactIcon,
  DownloadIcon,
  FilePenIcon,
  HeartPulseIcon,
  LayersIcon,
  PowerIcon,
  RepeatIcon,
  RocketIcon,
  ScrollTextIcon,
  SendIcon,
  ShieldCheckIcon,
  SplitIcon,
  ToggleLeftIcon,
  Undo2Icon,
  UserIcon,
  UsersRoundIcon,
} from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Session, useLoad } from './api.ts';
import { FeaturePeek, PersonPeek, PlacePeek, RequestPeek, SegmentPeek } from './cards.tsx';
import { toCsv } from './csv.ts';
import { auditPath, type Entry, type EntryPage, featuresOf, sayRest } from './entries.ts';
import { filterQuery, useFilters } from './filter.ts';
import { download, Nothing, nameLink, Problem, Show, useAction } from './kit.tsx';
import { sayMembers } from './members.tsx';
import { WithProject } from './overview.tsx';
import { own, time } from './policy.ts';
import { useDefinitions } from './project.tsx';
import { scopeHref, useScope } from './scope.tsx';
import { controlActions, memberFailures, SHARED, sayAction } from './words.ts';

const sayPeople = (count: number) => (count === 1 ? '1 person' : `${count} people`);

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

function useAudit(project: string, filters: FilterValues) {
  const session = useInject(Session);
  return (before?: number | null) =>
    session.send<EntryPage>(
      'GET',
      auditPath(project, [
        ...filterQuery(filters),
        ...(before ? ([['before', String(before)]] as [string, string][]) : []),
      ]),
    );
}

const icons: readonly (readonly [start: string, icon: ReactNode])[] = [
  ['draft.approve', <CircleCheckIcon key="approve" />],
  ['draft.schedule', <CalendarClockIcon key="schedule" />],
  ['draft.unschedule', <CalendarXIcon key="unschedule" />],
  ['draft.archive', <ArchiveIcon key="archive" />],
  ['draft', <FilePenIcon key="draft" />],
  ['publish', <SendIcon key="publish" />],
  ['rollback', <Undo2Icon key="rollback" />],
  ['emergency', <PowerIcon key="emergency" />],
  ['segment', <UsersRoundIcon key="segment" />],
  ['identities', <ContactIcon key="identities" />],
  ['experiment', <SplitIcon key="experiment" />],
  ['health', <HeartPulseIcon key="health" />],
  ['release', <RocketIcon key="release" />],
  ['repeat', <RepeatIcon key="repeat" />],
];
const strong = ['publish', 'rollback', 'emergency.restore'];

function toneOf({ action, outcome, healthy }: Entry) {
  if (outcome === 'failed' || action === 'emergency.kill' || healthy === false) return 'danger';
  return strong.includes(action) ? 'strong' : undefined;
}

/** The time, with what proves the entry and its exact place in the log. */
const When = ({ entry }: { entry: Entry }) => (
  <HoverCard
    label="About this entry"
    className="font-normal"
    card={
      <Facts
        facts={[
          ['Time', time(entry.atMs)],
          ['Position in the log', entry.seq],
          ...(entry.revision ? ([['Revision', entry.revision]] as const) : []),
          ['Action', <code key="action">{entry.action}</code>],
          [
            'Hash',
            <code key="hash" className="text-xs [overflow-wrap:anywhere]">
              {entry.hash}
            </code>,
          ],
        ]}
      />
    }
  >
    <time dateTime={new Date(entry.atMs).toISOString()}>
      {new Date(entry.atMs).toLocaleTimeString(undefined, { timeStyle: 'short' })}
    </time>
  </HoverCard>
);

function Sentence({ project, entry, name }: { project: string; entry: Entry; name?: string }) {
  const { environment, tenantId: tenant } = entry.scope;
  const place = { project, environment, tenant };
  const changed = entry.feature ? [] : featuresOf(entry);
  return (
    <>
      <p>
        <PersonPeek project={project} id={entry.actor} name={name} /> {sayAction(entry.action)}{' '}
        {entry.feature && <FeaturePeek {...place} feature={entry.feature} />}
        {entry.segment && <SegmentPeek {...place} segment={entry.segment} />}
        {entry.experiment && (
          <RouterLink
            className={nameLink}
            href={scopeHref(place, `experiments/${encodeURIComponent(entry.experiment)}`)}
          >
            {entry.experiment}
          </RouterLink>
        )}
        {entry.draftId && <RequestPeek {...place} id={entry.draftId} />} {sayRest(entry)}
        {entry.revision && (
          <span className="text-muted-foreground"> · revision {entry.revision}</span>
        )}
        {entry.outcome === 'failed' && <span className="text-destructive"> It failed.</span>}
      </p>
      {changed.length > 0 && (
        <p className="flex flex-wrap gap-x-3 gap-y-1">
          {changed.map((feature) => (
            <FeaturePeek key={feature} {...place} feature={feature} />
          ))}
        </p>
      )}
    </>
  );
}

function Entries({
  project,
  filters,
  version,
  places,
  names,
}: {
  project: string;
  filters: FilterValues;
  version: string;
  places: boolean;
  names: Readonly<Record<string, string>>;
}) {
  const read = useAudit(project, filters);
  const loaded = useLoad(`audit ${version}`, () => read());
  const [older, setOlder] = useState<EntryPage>();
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
              <Timeline
                label="Audit log"
                entries={list.map((entry) => ({
                  key: entry.id,
                  atMs: entry.atMs,
                  icon: icons.find(([start]) => entry.action.startsWith(start))?.[1],
                  tone: toneOf(entry),
                  time: <When entry={entry} />,
                  children: (
                    <>
                      <Sentence project={project} entry={entry} name={own(names, entry.actor)} />
                      {entry.reason && (
                        <p className="text-muted-foreground">
                          {(entry.segment && memberFailures[entry.reason]) ?? entry.reason}
                        </p>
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
                      {places && (
                        <p className="text-xs text-muted-foreground">
                          <PlacePeek
                            project={project}
                            environment={entry.scope.environment}
                            tenant={entry.scope.tenantId}
                            path="history"
                          />
                        </p>
                      )}
                    </>
                  ),
                }))}
              />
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
function Exports({
  project,
  name,
  filters,
}: {
  project: string;
  name: string;
  filters: FilterValues;
}) {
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
  place?: FilterValues;
  /** To choose from, in the log of a project. */
  environments?: readonly (string | readonly [string, string])[];
  tenants?: readonly string[];
  features: readonly string[];
  /** Another one loads the entries again. */
  version?: string;
}) {
  const session = useInject(Session);
  const path = `/admin/projects/${encodeURIComponent(project)}/actors`;
  const actors = useLoad(`${path} ${version}`, () =>
    session.send<Readonly<Record<string, string>>>('GET', path),
  );
  const names = actors.value ?? {};
  const fields: FilterField[] = [
    { key: 'actor', label: 'Person', icon: <UserIcon />, options: Object.entries(names) },
    {
      key: 'action',
      label: 'Action',
      icon: <ActivityIcon />,
      options: controlActions.map(([key, text]) => [
        key,
        text.charAt(0).toUpperCase() + text.slice(1),
      ]),
    },
    { key: 'feature', label: 'Feature', icon: <ToggleLeftIcon />, options: features },
    ...(environments
      ? [{ key: 'environment', label: 'Environment', icon: <LayersIcon />, options: environments }]
      : []),
    ...(environments && tenants.length > 0
      ? [{ key: 'tenant', label: 'Tenant', icon: <Building2Icon />, options: tenants }]
      : []),
    { key: 'time', label: 'Time', icon: <CalendarIcon /> },
  ];
  const [chosen, setChosen] = useFilters(fields.map(({ key }) => key));
  const filters = { ...chosen, ...place };
  const all = JSON.stringify([filters, version]);
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <Filters fields={fields} values={chosen} onChange={setChosen} />
        <Exports key={`export ${all}`} {...{ project, name, filters }} />
      </div>
      <Entries
        key={all}
        {...{ project, filters, names }}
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
          place={{ environment: [environment], tenant: [tenant ?? ''] }}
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
