// A project at a glance, and one of its tenants.
import type { FeatureManifest } from '@joinbud/gate';
import { useInject } from '@joinbud/react';
import { RouterLink, useRoute } from '@joinbud/react/router';
import { Card, CardContent } from '@joinbud/ui/card';
import { Figure, Parts } from '@joinbud/ui/chart';
import { List, ListItem, Muted, PageHeader, RowIcon, Section } from '@joinbud/ui/page';
import { LayersIcon } from 'lucide-react';
import { type Project, Session, useLoad } from './api.ts';
import { Unhealthy } from './health.tsx';
import { nameLink, Show } from './kit.tsx';
import { summarize } from './policy.ts';
import { useProjects } from './project.tsx';
import { inEffect } from './repeats.ts';
import { type Published, projectHref, scopeHref } from './scope.tsx';
import { Usage, unlessDenied } from './usage.tsx';
import { orNothing } from './words.ts';

export interface State {
  readonly environment: string;
  readonly manifest: FeatureManifest;
  readonly newest?: Published | undefined;
  readonly drafts: number;
  /** Applications that reported lately, and how many of them have the newest revision. */
  readonly clients: number;
  readonly current: number;
}

/** What is in effect in each environment, for a project or a tenant. */
export function useStates(project: string, environments: readonly string[], tenant?: string) {
  const session = useInject(Session);
  return useLoad(JSON.stringify(['states', project, tenant, environments]), () =>
    Promise.all(
      environments.map(async (environment) => {
        const client = session.client({
          project,
          environment,
          ...(tenant === undefined ? {} : { tenantId: tenant }),
        });
        const load = async (): Promise<State> => {
          const [manifest, config, drafts, { clients, current }] = await Promise.all([
            client.manifest(),
            client.config().catch(orNothing),
            client.drafts(),
            client.propagation(),
          ]);
          const newest: Published | undefined = config && (await client.revision(config.revision));
          return { environment, manifest, newest, drafts: drafts.length, clients, current };
        };
        return [environment, await load().catch(unlessDenied)] as const;
      }),
    ),
  );
}

function Rollouts({ state: { manifest, newest } }: { state: State }) {
  const content = inEffect(newest);
  const now = Date.now();
  const count = { everyone: 0, some: 0, nobody: 0, off: 0 };
  for (const [key, definition] of Object.entries(manifest.features)) {
    const own = <T,>(from: Readonly<Record<string, T>> = {}) =>
      Object.hasOwn(from, key) ? from[key] : undefined;
    const { share = 0, off } = summarize(definition, own(content), own(newest?.kills), now);
    count[off ? 'off' : share >= 100 ? 'everyone' : share > 0 ? 'some' : 'nobody'] += 1;
  }
  return (
    <Parts
      parts={[
        { name: 'On for everyone', value: count.everyone, tone: 'strong' },
        { name: 'On for some', value: count.some, tone: 'medium' },
        { name: 'Off', value: count.nobody, tone: 'weak' },
        { name: 'Switched off', value: count.off, tone: 'danger' },
      ]}
    />
  );
}

export const counted = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;

/** The project of the address, once it is known. */
export function WithProject({ children }: { children: (project: Project) => React.ReactNode }) {
  const name = useRoute().match.params.project ?? '';
  const loaded = useProjects();
  return (
    <Show loaded={loaded}>
      {({ projects }) => {
        const project = projects.find((one) => one.name === name);
        return project ? (
          children(project)
        ) : (
          <p>This project does not exist, or you have no role in it.</p>
        );
      }}
    </Show>
  );
}

function ProjectOverview({ project }: { project: Project }) {
  const { name, tenants } = project;
  const environments = project.environments.map((one) => one.name);
  const loaded = useStates(name, environments);
  return (
    <Show loaded={loaded}>
      {(states) => {
        const known = states.flatMap(([, state]) => (state ? [state] : []));
        const features = Object.keys(known[0]?.manifest.features ?? {});
        const figures = [
          ['Features', features.length, '/features'],
          ['Environments', environments.length, '/environments'],
          ['Tenants', tenants.length, '/tenants'],
        ] as const;
        return (
          <>
            <ul className="grid grid-cols-2 gap-4 lg:grid-cols-4" aria-label="In numbers">
              {figures.map(([label, value, path]) => (
                <li key={label}>
                  <RouterLink
                    href={projectHref(name, path)}
                    className="block rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <Card className="hover:border-foreground/30">
                      <CardContent>
                        <Figure label={label}>{value}</Figure>
                      </CardContent>
                    </Card>
                  </RouterLink>
                </li>
              ))}
              <li>
                <Card>
                  <CardContent>
                    <Figure label="Open change requests">
                      {known.reduce((all, { drafts }) => all + drafts, 0)}
                    </Figure>
                  </CardContent>
                </Card>
              </li>
            </ul>
            <Unhealthy project={project} />
            <Usage project={name} environments={environments} features={features} />
            <Section
              title="Who gets the features"
              hint="What the published rules say in each environment."
              flush
            >
              <List aria-label="Rollout by environment">
                {states.map(([environment, state]) => (
                  <ListItem key={environment} className="gap-3">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                      <RouterLink
                        className={nameLink}
                        href={scopeHref({ project: name, environment })}
                      >
                        {environment}
                      </RouterLink>
                      <Muted>
                        {!state
                          ? 'You have no role here'
                          : [
                              counted(state.drafts, 'open change request'),
                              state.clients === 0
                                ? 'no application reported lately'
                                : `${state.current} of ${counted(state.clients, 'application')} up to date`,
                            ].join(', ')}
                      </Muted>
                    </div>
                    {state && features.length > 0 && <Rollouts state={state} />}
                  </ListItem>
                ))}
              </List>
            </Section>
          </>
        );
      }}
    </Show>
  );
}

export function ProjectPage() {
  const name = useRoute().match.params.project ?? '';
  return (
    <>
      <PageHeader>{name}</PageHeader>
      <WithProject>{(project) => <ProjectOverview key={name} project={project} />}</WithProject>
    </>
  );
}

function TenantOverview({ project, tenant }: { project: Project; tenant: string }) {
  const { name } = project;
  const environments = project.environments.map((one) => one.name);
  const loaded = useStates(name, environments, tenant);
  if (!project.tenants.includes(tenant))
    return <p>This tenant does not exist, or you have no role in it.</p>;
  return (
    <Show loaded={loaded}>
      {(states) => {
        const manifest = states.find(([, state]) => state)?.[1]?.manifest;
        const open = Object.entries(manifest?.features ?? {})
          .filter(([, { authority }]) => authority?.tenant)
          .map(([key]) => key);
        return (
          <>
            <Section
              title="Environments"
              hint={`${counted(open.length, 'feature')} of this project can have rules of its own for a tenant.`}
              flush
            >
              <List aria-label={`Environments of ${tenant}`}>
                {states.map(([environment, state]) => {
                  const own = Object.keys({ ...state?.newest?.content, ...state?.newest?.kills });
                  return (
                    <ListItem key={environment} className="flex-row items-center gap-3">
                      <RowIcon>
                        <LayersIcon />
                      </RowIcon>
                      <div className="min-w-0 flex-1">
                        <RouterLink
                          className={nameLink}
                          href={scopeHref({ project: name, environment, tenant })}
                        >
                          {environment}
                        </RouterLink>
                        <Muted>
                          {!state
                            ? 'You have no role here'
                            : `${
                                own.length === 0
                                  ? 'The rules of the project apply'
                                  : `Own rules for ${own.join(', ')}`
                              }, ${counted(state.drafts, 'open change request')}`}
                        </Muted>
                      </div>
                    </ListItem>
                  );
                })}
              </List>
            </Section>
            <Usage project={name} tenant={tenant} environments={environments} features={open} />
          </>
        );
      }}
    </Show>
  );
}

export function TenantPage() {
  const { project = '', tenant = '' } = useRoute().match.params;
  return (
    <>
      <PageHeader description={`Tenant of ${project}`}>{tenant}</PageHeader>
      <WithProject>
        {(one) => <TenantOverview key={`${project}/${tenant}`} project={one} tenant={tenant} />}
      </WithProject>
    </>
  );
}
