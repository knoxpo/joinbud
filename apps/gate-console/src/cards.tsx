// Cards about what a text names: a person, an environment, a feature, a segment or a change
// request. A card asks the server when it opens, and not before.
import { useInject } from '@joinbud/react';
import { RouterLink } from '@joinbud/react/router';
import { Badge } from '@joinbud/ui/badge';
import { HoverCard } from '@joinbud/ui/hover-card';
import { Muted } from '@joinbud/ui/page';
import { type ReactNode, useEffect } from 'react';
import { type Grant, type Loaded, Session, useLoad } from './api.ts';
import { auditPath, type EntryPage, sayEntry } from './entries.ts';
import { KindIcon, kinds, Rollout } from './features.tsx';
import { own, sayCondition, summarize, time } from './policy.ts';
import { useDefinitions, useProjects } from './project.tsx';
import { inEffect } from './repeats.ts';
import { type Published, projectHref, scopeHref } from './scope.tsx';
import type { ServerDraft } from './trial.ts';
import { orNothing, orUnseen, placeName, roleNames, SHARED } from './words.ts';

interface Place {
  readonly project: string;
  readonly environment: string;
  readonly tenant?: string | undefined;
}

/** What a card shows once it is there. The space is taken before, so that nothing jumps. */
function Fetched<T>({
  loaded: { value, error },
  children,
}: {
  loaded: Loaded<T>;
  children: (value: T) => ReactNode;
}) {
  if (value !== undefined) return children(value);
  if (error !== undefined) return <Muted>There is no more to see here for you.</Muted>;
  return (
    <div role="status" className="flex animate-pulse flex-col gap-2 motion-reduce:animate-none">
      <span className="sr-only">Loading</span>
      <span className="h-3 w-3/4 rounded bg-muted" />
      <span className="h-3 w-1/2 rounded bg-muted" />
    </div>
  );
}

const Title = ({
  icon,
  badges,
  children,
}: {
  icon?: ReactNode;
  badges?: ReactNode;
  children: ReactNode;
}) => (
  <div className="flex items-center gap-3">
    {icon}
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      <p className="min-w-0 font-medium [overflow-wrap:anywhere]">{children}</p>
      {badges}
    </div>
  </div>
);

const Rows = ({ rows }: { rows: readonly (readonly [name: string, value: ReactNode])[] }) => (
  <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
    {rows.map(([name, value]) => (
      <div key={name} className="contents">
        <dt className="text-muted-foreground">{name}</dt>
        <dd className="min-w-0 text-right [overflow-wrap:anywhere]">{value}</dd>
      </div>
    ))}
  </dl>
);

/** What is in effect in a place, or null where nothing was published or may be seen. */
function usePublished({ project, environment, tenant }: Place) {
  const session = useInject(Session);
  return useLoad(`published ${scopeHref({ project, environment, tenant })}`, async () => {
    const client = session.client({
      project,
      environment,
      ...(tenant === undefined ? {} : { tenantId: tenant }),
    });
    const config = await client.config().catch(orUnseen);
    return config ? ((await client.revision(config.revision)) as Published) : null;
  });
}

type Actor =
  | { readonly kind: 'unknown' }
  | {
      readonly kind: 'person' | 'key';
      readonly name: string;
      readonly admin?: boolean;
      readonly disabled?: boolean;
      readonly owner?: boolean;
      readonly grants: readonly Grant[];
    };

function PersonCard({ project, id, name }: { project: string; id: string; name: string }) {
  const session = useInject(Session);
  const path = `/admin/projects/${encodeURIComponent(project)}/actors/${encodeURIComponent(id)}`;
  const loaded = useLoad(path, () => session.send<Actor>('GET', path));
  const log = auditPath(project, [['actor', id]]);
  const last = useLoad(log, () => session.send<EntryPage>('GET', log));
  const about = loaded.value;
  const known = about && about.kind !== 'unknown' ? about : undefined;
  return (
    <>
      <Title
        icon={
          <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary font-medium text-primary-foreground uppercase">
            {name.charAt(0)}
          </span>
        }
        badges={
          <>
            {known?.kind === 'key' && <Badge variant="outline">API key</Badge>}
            {known?.owner && <Badge variant="secondary">Owner</Badge>}
            {known?.admin && <Badge variant="secondary">Administrator</Badge>}
            {known?.disabled && <Badge variant="warning">Disabled</Badge>}
          </>
        }
      >
        {name}
      </Title>
      <Fetched loaded={loaded}>
        {(one) =>
          one.kind === 'unknown' ? (
            <Muted>Has no role in this project now.</Muted>
          ) : one.grants.length === 0 ? (
            <Muted>
              {one.admin
                ? 'Administers the server, and has no other role in this project.'
                : 'Has no role here that you can see.'}
            </Muted>
          ) : (
            <Rows
              rows={one.grants.map(({ role, environment, tenant }) => [
                [
                  environment ? placeName(environment) : 'All environments',
                  tenant === '*' ? 'all tenants' : tenant,
                ]
                  .filter(Boolean)
                  .join(', '),
                roleNames[role]?.split(':')[0] ?? role,
              ])}
            />
          )
        }
      </Fetched>
      <Fetched loaded={last}>
        {({ entries }) =>
          entries.length > 0 && (
            <div className="flex flex-col gap-1.5 border-t pt-3">
              <p className="text-xs text-muted-foreground">Latest in this project</p>
              <ul className="flex flex-col gap-1.5">
                {entries.slice(0, 3).map((entry) => (
                  <li key={entry.id}>
                    <span className="[overflow-wrap:anywhere]">{sayEntry(entry)}</span>{' '}
                    <span className="text-xs text-muted-foreground">
                      {placeName(entry.scope.environment)}, {time(entry.atMs)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )
        }
      </Fetched>
    </>
  );
}

/** Somebody, or an API key, whose `id` is not its name. */
export const PersonPeek = ({
  project,
  id,
  name = id,
}: {
  project: string;
  id: string;
  name?: string | undefined;
}) => (
  <HoverCard label={`About ${name}`} card={<PersonCard {...{ project, id, name }} />}>
    {name}
  </HoverCard>
);

/** Several people, with commas. */
export const People = ({ project, ids }: { project: string; ids: readonly string[] }) =>
  ids.map((id, i) => (
    <span key={id}>
      {i > 0 && ', '}
      <PersonPeek project={project} id={id} />
    </span>
  ));

function EnvironmentCard({ project, environment, tenant }: Place) {
  const session = useInject(Session);
  const projects = useProjects();
  // Another person may have changed them.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once for each time it opens
  useEffect(() => void projects.reload(), []);
  const one = projects.value?.projects.find(({ name }) => name === project);
  const settings =
    environment === SHARED
      ? one?.sharedSegments
      : one?.environments.find(({ name }) => name === environment);
  const place = { project, environment, tenant };
  const published = usePublished(place);
  const drafts = useLoad(`drafts ${scopeHref(place)}`, async () => {
    const at = { project, environment, ...(tenant === undefined ? {} : { tenantId: tenant }) };
    return (await session.client(at).drafts().catch(orUnseen)) ?? null;
  });
  return (
    <>
      <Title>{[tenant, placeName(environment)].filter(Boolean).join(' in ')}</Title>
      <Fetched loaded={published}>
        {(newest) => (
          <Rows
            rows={[
              ...(newest
                ? ([
                    ['Revision', newest.revision],
                    ...(newest.config.issuedAtMs === undefined
                      ? []
                      : ([['Published', time(newest.config.issuedAtMs)]] as const)),
                    ['Features with rules', Object.keys(newest.content).length],
                    ...(Object.keys(newest.kills).length
                      ? ([['Switched off', Object.keys(newest.kills).join(', ')]] as const)
                      : []),
                  ] as const)
                : ([['Published', 'Nothing that you can see']] as const)),
              ...(drafts.value ? ([['Open change requests', drafts.value.length]] as const) : []),
              ...(settings ? ([['Approvals needed', settings.approvals]] as const) : []),
            ]}
          />
        )}
      </Fetched>
    </>
  );
}

/** An environment, or a tenant in it. */
export const PlacePeek = ({ path = '', ...place }: Place & { path?: string }) => (
  <HoverCard
    link={<RouterLink href={scopeHref(place, path)} />}
    label={`About ${placeName(place.environment)}`}
    card={<EnvironmentCard {...place} />}
  >
    {[place.tenant, placeName(place.environment)].filter(Boolean).join(' in ')}
  </HoverCard>
);

function FeatureIn({ feature, ...place }: Place & { feature: string }) {
  const { value: newest, ...rest } = usePublished(place);
  const { loaded } = useDefinitions(place.project);
  const definition = own(loaded.value?.definitions.features ?? {}, feature);
  return (
    <li className="flex flex-col gap-1">
      <span className="text-xs text-muted-foreground">
        {[place.tenant, placeName(place.environment)].filter(Boolean).join(' in ')}
      </span>
      <Fetched loaded={{ value: newest, ...rest }}>
        {(one) =>
          one && definition ? (
            <Rollout
              summary={summarize(
                definition,
                own(inEffect(one), feature),
                own(one.kills, feature),
                Date.now(),
              )}
            />
          ) : (
            <span>Nothing published that you can see</span>
          )
        }
      </Fetched>
    </li>
  );
}

function FeatureCard({
  project,
  feature,
  environment,
  tenant,
}: {
  project: string;
  feature: string;
  environment?: string | undefined;
  tenant?: string | undefined;
}) {
  const session = useInject(Session);
  const { loaded } = useDefinitions(project);
  const projects = useProjects();
  const path = `/admin/projects/${encodeURIComponent(project)}/changes`;
  const changes = useLoad(path, () => session.send<Readonly<Record<string, number>>>('GET', path));
  const places =
    environment === undefined
      ? (projects.value?.projects.find(({ name }) => name === project)?.environments ?? []).map(
          ({ name }) => name,
        )
      : [environment];
  const changed = own(changes.value ?? {}, feature);
  return (
    <Fetched loaded={loaded}>
      {({ definitions }) => {
        const definition = own(definitions.features, feature);
        if (!definition)
          return (
            <>
              <Title>{feature}</Title>
              <Muted>This feature does not exist any more.</Muted>
            </>
          );
        return (
          <>
            <Title
              icon={<KindIcon kind={definition.kind} />}
              badges={
                definition.lifecycle && <Badge variant="secondary">{definition.lifecycle}</Badge>
              }
            >
              {feature}
            </Title>
            {definition.description && <p>{definition.description}</p>}
            <Rows
              rows={[
                ['Kind', kinds[definition.kind]],
                ...(definition.owner ? ([['Owner', definition.owner]] as const) : []),
                ...(changed === undefined ? [] : ([['Last change', time(changed)]] as const)),
              ]}
            />
            <ul className="flex flex-col gap-2.5 border-t pt-3">
              {places.map((name) => (
                <FeatureIn key={name} {...{ project, feature, tenant }} environment={name} />
              ))}
            </ul>
          </>
        );
      }}
    </Fetched>
  );
}

/** A feature in one place, or in the whole project. */
export function FeaturePeek(about: Parameters<typeof FeatureCard>[0]) {
  const { project, feature, environment, tenant } = about;
  const path = `features/${encodeURIComponent(feature)}`;
  return (
    <HoverCard
      link={
        <RouterLink
          href={
            environment === undefined
              ? projectHref(project, `/${path}`)
              : scopeHref({ project, environment, tenant }, path)
          }
        />
      }
      label={`About ${feature}`}
      card={<FeatureCard {...about} />}
    >
      {feature}
    </HoverCard>
  );
}

function SegmentCard({ segment, ...place }: Place & { segment: string }) {
  return (
    <Fetched loaded={usePublished(place)}>
      {(newest) => {
        const config = newest?.config;
        const all = config && 'segments' in config ? (config.segments ?? {}) : {};
        const found = own(all, segment);
        const count = own(newest?.members ?? {}, segment)?.count;
        return (
          <>
            <Title>{segment}</Title>
            {found?.description && <p>{found.description}</p>}
            {!found ? (
              <Muted>It is not published now.</Muted>
            ) : 'if' in found ? (
              <Rows rows={[['In it if', sayCondition(found.if)]]} />
            ) : (
              <Rows
                rows={[
                  ['Kind', 'A list of ids'],
                  ...(count === undefined ? [] : ([['Members', count.toLocaleString()]] as const)),
                ]}
              />
            )}
          </>
        );
      }}
    </Fetched>
  );
}

export const SegmentPeek = ({ segment, ...place }: Place & { segment: string }) => (
  <HoverCard
    link={<RouterLink href={scopeHref(place, `segments/${encodeURIComponent(segment)}`)} />}
    label={`About ${segment}`}
    card={<SegmentCard {...place} segment={segment} />}
  >
    {segment}
  </HoverCard>
);

function RequestCard({ id, ...place }: Place & { id: string }) {
  const { project, environment, tenant } = place;
  const session = useInject(Session);
  const loaded = useLoad(`draft ${id}`, async () => {
    const at = { project, environment, ...(tenant === undefined ? {} : { tenantId: tenant }) };
    const draft = await session.client(at).draft(id).catch(orNothing);
    return (draft as ServerDraft | undefined) ?? null;
  });
  return (
    <Fetched loaded={loaded}>
      {(draft) =>
        !draft ? (
          <Muted>This change request does not exist any more.</Muted>
        ) : (
          <>
            <Title
              badges={
                <Badge variant="secondary">
                  {{ open: 'Open', published: 'Published', archived: 'Closed' }[draft.status]}
                </Badge>
              }
            >
              {draft.title ?? `Change request ${id.slice(0, 8)}`}
            </Title>
            {draft.description && <p>{draft.description}</p>}
            <Rows
              rows={[
                ['In', [tenant, placeName(environment)].filter(Boolean).join(' in ')],
                ['By', draft.authors.join(', ')],
                ...(draft.approvals.length
                  ? ([['Approved by', draft.approvals.map(({ by }) => by).join(', ')]] as const)
                  : []),
                ...(draft.schedule && draft.status === 'open'
                  ? ([['Planned for', time(draft.schedule.atMs)]] as const)
                  : []),
              ]}
            />
          </>
        )
      }
    </Fetched>
  );
}

export const RequestPeek = ({
  id,
  children,
  ...place
}: Place & { id: string; children?: ReactNode }) => (
  <HoverCard
    link={<RouterLink href={scopeHref(place, `change-requests/${encodeURIComponent(id)}`)} />}
    label="About the change request"
    card={<RequestCard {...place} id={id} />}
  >
    {children ?? id.slice(0, 8)}
  </HoverCard>
);
