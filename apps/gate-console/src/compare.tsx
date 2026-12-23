// What differs: between two environments, for one feature everywhere, and between two people.
import type { FeatureScope, SegmentMap } from '@joinbud/gate';
import { diffPolicies, diffSegments, type PolicyMap } from '@joinbud/gate/analysis';
import { canonicalJson } from '@joinbud/gate/schema';
import type { Draft, Permission } from '@joinbud/gate-server/control';
import { useInject } from '@joinbud/react';
import { RouterLink, useRoute } from '@joinbud/react/router';
import { Badge } from '@joinbud/ui/badge';
import { Button } from '@joinbud/ui/button';
import { Card } from '@joinbud/ui/card';
import { FieldLegend, FieldSet } from '@joinbud/ui/field';
import { Choice } from '@joinbud/ui/form-fields';
import { Actions, List, ListItem, Muted, PageHeader, Section } from '@joinbud/ui/page';
import { ArrowLeftRightIcon } from 'lucide-react';
import { type ReactNode, useRef, useState } from 'react';
import { controlPath, type Project, Session, useLoad } from './api.ts';
import { Rollout } from './features.tsx';
import { nameLink, Problem, Show, Tabs, useAction } from './kit.tsx';
import { sayMembers, segmentPath } from './members.tsx';
import { navigate } from './navigate.ts';
import { counted, type State, useStates, WithProject } from './overview.tsx';
import { PersonFields, readPerson, sayPerson } from './person.tsx';
import { describe, describeSegment, own, type Segments, segmentsIn, summarize } from './policy.ts';
import { projectHref, scopeHref } from './scope.tsx';
import { Decisions } from './test.tsx';
import { loadSetup, type Person, scopeFor } from './trial.ts';

const Comparing = ({
  description,
  children,
}: {
  description: string;
  children: (project: Project) => ReactNode;
}) => {
  const name = useRoute().match.params.project ?? '';
  return (
    <>
      <PageHeader description={description}>Compare</PageHeader>
      <Tabs
        label="Compare"
        tabs={[
          [projectHref(name, '/compare'), 'Environments'],
          [projectHref(name, '/compare/feature'), 'One feature'],
          [projectHref(name, '/compare/people'), 'People'],
        ]}
      />
      <WithProject>{children}</WithProject>
    </>
  );
};

/** The rules of a feature in one environment. */
function Rules({ project, state, feature }: { project: string; state: State; feature: string }) {
  const { environment, manifest, newest } = state;
  const definition = own(manifest.features, feature);
  const policy = own(newest?.content ?? {}, feature);
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-lg border p-3">
      <RouterLink
        className={nameLink}
        href={scopeHref({ project, environment }, `features/${encodeURIComponent(feature)}`)}
      >
        {environment}
      </RouterLink>
      {definition && (
        <Rollout
          summary={summarize(definition, policy, own(newest?.kills ?? {}, feature), Date.now())}
        />
      )}
      <ul className="flex flex-col gap-1 text-muted-foreground">
        {describe(policy).map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </div>
  );
}

function Difference({
  project,
  from,
  to,
  mayCopy,
}: {
  project: string;
  from: State;
  to: State;
  mayCopy: boolean;
}) {
  const session = useInject(Session);
  const [only, setOnly] = useState('different');
  const { busy, error, run } = useAction();
  const [mine, theirs]: PolicyMap[] = [from.newest?.content ?? {}, to.newest?.content ?? {}];
  const different = diffPolicies(theirs ?? {}, mine ?? {}).map(({ feature }) => feature);
  const features = only === 'all' ? Object.keys(from.manifest.features) : different;
  const [ours, others]: Segments[] = [from.newest?.segments ?? {}, to.newest?.segments ?? {}];
  const copy = (list: readonly string[]) =>
    run(async () => {
      const next: Record<string, PolicyMap[string]> = { ...theirs };
      for (const feature of list) {
        const policy = own(mine ?? {}, feature);
        if (policy) next[feature] = policy;
        else delete next[feature];
      }
      const place = { project, environment: to.environment };
      // Segments that the rules use come along, unless the environment has them.
      const segments = { ...others };
      const wanted = list.flatMap((feature) => segmentsIn(own(mine ?? {}, feature)));
      for (const name of wanted) {
        const segment = own(ours ?? {}, name);
        if (!segment || own(segments, name)) continue;
        segments[name] = segment;
        wanted.push(...segmentsIn(segment));
      }
      const source = controlPath({ project, environment: from.environment });
      const members: Record<string, unknown> = {};
      for (const name of Object.keys(from.newest?.members ?? {})) {
        if (!own(segments, name) || own(others ?? {}, name)) continue;
        const path = `${source}/segments/${encodeURIComponent(name)}/members`;
        const { members: ids } = await session.send<{ members: string[] }>('GET', path);
        members[name] = await session.send('POST', `${controlPath(place)}/lists`, { members: ids });
      }
      const { id } = await session.send<Draft>('POST', `${controlPath(place)}/drafts`, {
        features: next,
        segments,
        members,
        base: to.newest?.contentRevision ?? 0,
        title: `Copy ${list.length === 1 ? list[0] : counted(list.length, 'feature')} from ${from.environment}`,
      });
      await navigate(scopeHref(place, `change-requests/${encodeURIComponent(id)}`));
    });
  const changed = diffSegments((others ?? {}) as SegmentMap, (ours ?? {}) as SegmentMap);
  return (
    <>
      <Section
        title={
          different.length === 0
            ? 'The rules are the same'
            : `${counted(different.length, 'feature')} with other rules`
        }
        hint={`Copying makes a change request for ${to.environment}. It publishes nothing, and leaves kill switches alone.`}
        flush
        actions={
          <>
            <Choice
              label="Show"
              hideLabel
              className="w-44"
              value={only}
              onChange={setOnly}
              options={[
                ['different', 'Only differences'],
                ['all', 'All features'],
              ]}
            />
            {mayCopy && different.length > 1 && (
              <Button variant="outline" disabled={busy} onClick={() => copy(different)}>
                Copy all to {to.environment}
              </Button>
            )}
          </>
        }
      >
        <Problem error={error} />
        <List aria-label="Features" className="empty:hidden">
          {features.map((feature) => (
            <ListItem key={feature} className="gap-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-medium">{feature}</h3>
                {only === 'all' && different.includes(feature) && (
                  <Badge variant="warning">Different</Badge>
                )}
                {mayCopy && different.includes(feature) && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="ml-auto"
                    aria-label={`Copy ${feature} to ${to.environment}`}
                    disabled={busy}
                    onClick={() => copy([feature])}
                  >
                    Copy to {to.environment}
                  </Button>
                )}
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                <Rules {...{ project, feature }} state={from} />
                <Rules {...{ project, feature }} state={to} />
              </div>
            </ListItem>
          ))}
        </List>
      </Section>
      {changed.length > 0 && (
        <Section
          title={`${counted(changed.length, 'segment')} that differ`}
          hint="Rules with the same words can mean other people here. Copying a feature brings segments that are missing there, and leaves the others."
          flush
        >
          <List aria-label="Segments">
            {changed.map(({ segment }) => (
              <ListItem key={segment} className="gap-3 text-sm">
                <h3 className="font-medium">{segment}</h3>
                <div className="grid gap-3 md:grid-cols-2">
                  {[
                    { state: from, one: own(ours ?? {}, segment) },
                    { state: to, one: own(others ?? {}, segment) },
                  ].map(({ state: { environment, newest }, one }) => (
                    <div
                      key={environment}
                      className="flex min-w-0 flex-col gap-2 rounded-lg border p-3"
                    >
                      <RouterLink
                        className={nameLink}
                        href={scopeHref(
                          { project, environment },
                          one ? segmentPath(segment) : 'segments',
                        )}
                      >
                        {environment}
                      </RouterLink>
                      <ul className="flex flex-col gap-1 text-muted-foreground">
                        {describeSegment(one).map((line) => (
                          <li key={line}>{line}</li>
                        ))}
                        {one && !('if' in one) && (
                          <li>{sayMembers(own(newest?.members ?? {}, segment)?.count ?? 0)}</li>
                        )}
                      </ul>
                    </div>
                  ))}
                </div>
              </ListItem>
            ))}
          </List>
        </Section>
      )}
    </>
  );
}

function CompareEnvironments({ project }: { project: Project }) {
  const { name } = project;
  const session = useInject(Session);
  const names = project.environments.map((one) => one.name);
  const query = useRoute().match.queryParamMap;
  const pick = (key: string, fallback: string | undefined) =>
    names.find((one) => one === query.get(key)) ?? fallback;
  const from = pick('from', names[0]) ?? '';
  const to =
    pick(
      'to',
      names.find((one) => one !== from),
    ) ?? '';
  const go = (from: string, to: string) =>
    navigate(projectHref(name, `/compare?${new URLSearchParams({ from, to })}`));
  const loaded = useStates(name, [from, to]);
  const access = `/admin/access/${encodeURIComponent(name)}/${encodeURIComponent(to)}`;
  const permissions = useLoad(access, () => session.send<Permission[]>('GET', access));
  if (names.length < 2) return <Muted>Add another environment first.</Muted>;
  return (
    <>
      <div className="flex flex-wrap items-end gap-2">
        <Choice
          label="Environment"
          className="w-auto min-w-40 flex-1"
          value={from}
          onChange={(next) => void go(next, next === to ? from : to)}
          options={names}
        />
        <Button
          variant="outline"
          size="icon"
          aria-label="Swap them"
          onClick={() => void go(to, from)}
        >
          <ArrowLeftRightIcon />
        </Button>
        <Choice
          label="Compare with"
          className="w-auto min-w-40 flex-1"
          value={to}
          onChange={(next) => void go(next === from ? to : from, next)}
          options={names}
        />
      </div>
      <Show loaded={loaded}>
        {(states) => {
          const [one, other] = states.map(([, state]) => state);
          return one && other ? (
            <Difference
              key={`${from} ${to}`}
              project={name}
              from={one}
              to={other}
              mayCopy={permissions.value?.includes('draft') ?? false}
            />
          ) : (
            <p>You have no role in one of these environments.</p>
          );
        }}
      </Show>
    </>
  );
}

export const Compare = () => (
  <Comparing description="Where the rules of two environments differ. Copy what should be the same.">
    {(project) => <CompareEnvironments project={project} />}
  </Comparing>
);

function FeatureEverywhere({ project }: { project: Project }) {
  const { name } = project;
  const loaded = useStates(
    name,
    project.environments.map((one) => one.name),
  );
  const asked = useRoute().match.queryParamMap.get('feature');
  return (
    <Show loaded={loaded}>
      {(all) => {
        const states = all.flatMap(([, state]) => (state ? [state] : []));
        const features = Object.keys(states[0]?.manifest.features ?? {});
        const feature = features.find((one) => one === asked) ?? features[0];
        if (feature === undefined) return <Muted>There are no features to compare.</Muted>;
        const rules = states.map(({ newest }) =>
          canonicalJson(own(newest?.content ?? {}, feature) ?? {}),
        );
        return (
          <>
            <Choice
              label="Feature"
              value={feature}
              onChange={(next) =>
                void navigate(
                  projectHref(name, `/compare/feature?feature=${encodeURIComponent(next)}`),
                )
              }
              options={features}
            />
            <p>
              {new Set(rules).size === 1
                ? 'It has the same rules everywhere.'
                : 'Its rules are not the same everywhere.'}
            </p>
            <Card className="grid gap-3 p-4 text-sm md:grid-cols-2">
              {states.map((state) => (
                <Rules key={state.environment} project={name} state={state} feature={feature} />
              ))}
            </Card>
          </>
        );
      }}
    </Show>
  );
}

export const CompareFeature = () => (
  <Comparing description="Who gets one feature in each environment.">
    {(project) => <FeatureEverywhere project={project} />}
  </Comparing>
);

interface Pair {
  readonly people: readonly [Person, Person];
  readonly scopes: readonly [FeatureScope, FeatureScope];
}

function TwoPeople({ project, environment }: { project: Project; environment: string }) {
  const { name } = project;
  const session = useInject(Session);
  const forms = [useRef<HTMLFormElement>(null), useRef<HTMLFormElement>(null)] as const;
  const [pair, setPair] = useState<Pair>();
  const { busy, error, run } = useAction();
  const loaded = useLoad(`people ${name} ${environment}`, () =>
    session.client({ project: name, environment }).manifest(),
  );
  return (
    <Show loaded={loaded}>
      {(manifest) => {
        const compare = () =>
          run(async () => {
            const read = (form: HTMLFormElement | null) =>
              readPerson(form ? new FormData(form) : new FormData(), manifest);
            const people = [read(forms[0].current), read(forms[1].current)] as const;
            const setup = await loadSetup(
              session.client,
              { project: name, environment },
              people.map(({ context }) => context.tenantId),
            );
            setPair({ people, scopes: [scopeFor(setup, people[0]), scopeFor(setup, people[1])] });
          });
        return (
          <>
            <Choice
              label="Environment"
              value={environment}
              onChange={(next) =>
                void navigate(
                  projectHref(name, `/compare/people?environment=${encodeURIComponent(next)}`),
                )
              }
              options={project.environments.map((one) => one.name)}
            />
            <div className="grid gap-4 lg:grid-cols-2">
              {(['First person', 'Second person'] as const).map((label, i) => (
                <form
                  key={label}
                  ref={forms[i as 0 | 1]}
                  aria-label={label}
                  onSubmit={(event) => {
                    event.preventDefault();
                    void compare();
                  }}
                >
                  <FieldSet className="rounded-xl border bg-card p-4">
                    <FieldLegend className="float-left mb-0">{label}</FieldLegend>
                    <PersonFields manifest={manifest} tenants={project.tenants} />
                  </FieldSet>
                </form>
              ))}
            </div>
            <Problem error={error} />
            <Actions>
              <Button disabled={busy} onClick={compare}>
                Compare
              </Button>
            </Actions>
            <div role="status" className="empty:hidden">
              {pair && (
                <Section
                  title="What they get"
                  hint={`First: ${sayPerson(pair.people[0])}. Second: ${sayPerson(pair.people[1])}.`}
                  flush
                >
                  <Decisions
                    project={name}
                    environment={environment}
                    name="First"
                    tried={{
                      now: pair.scopes[0],
                      other: { name: 'Second', scope: pair.scopes[1] },
                    }}
                  />
                </Section>
              )}
            </div>
          </>
        );
      }}
    </Show>
  );
}

export function ComparePeople() {
  const chosen = useRoute().match.queryParamMap.get('environment');
  return (
    <Comparing description="Why one person sees something that another does not. Nothing is stored.">
      {(project) => {
        const names = project.environments.map((one) => one.name);
        const environment = names.find((one) => one === chosen) ?? names[0];
        return environment === undefined ? (
          <Muted>Add an environment first.</Muted>
        ) : (
          <TwoPeople key={environment} project={project} environment={environment} />
        );
      }}
    </Comparing>
  );
}
