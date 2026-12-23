// Features that need each other, and features that exclude each other.
import type { FeatureDefinition } from '@joinbud/gate';
import { RouterLink } from '@joinbud/react/router';
import { Badge } from '@joinbud/ui/badge';
import { List, ListItem, Muted, PageHeader, Section } from '@joinbud/ui/page';
import { WorkflowIcon } from 'lucide-react';
import type { Project } from './api.ts';
import { own } from './feature.tsx';
import { Nothing, nameLink, Show } from './kit.tsx';
import { type State, useStates, WithProject } from './overview.tsx';
import { neverIs, say, summarize } from './policy.ts';
import { useDefinitions } from './project.tsx';
import { projectHref } from './scope.tsx';

type Features = Readonly<Record<string, FeatureDefinition>>;
type States = readonly (readonly [string, State | undefined])[];

function groupBy<T>(list: readonly T[], keyOf: (item: T) => string) {
  const groups = new Map<string, T[]>();
  for (const item of list) groups.set(keyOf(item), [...(groups.get(keyOf(item)) ?? []), item]);
  return groups;
}

/** Environments where rules give somebody the feature, but nobody has what it needs. */
const brokenIn = (
  features: Features,
  states: States,
  feature: string,
  need: { feature: string; equals: unknown },
) =>
  states.flatMap(([environment, state]) => {
    const [definition, needed] = [own(features, feature), own(features, need.feature)];
    if (!state || !definition || !needed) return [];
    const { content = {}, kills = {} } = state.newest ?? {};
    const now = Date.now();
    const { off, share = 0 } = summarize(
      definition,
      own(content, feature),
      own(kills, feature),
      now,
    );
    const broken = neverIs(
      needed,
      own(content, need.feature),
      own(kills, need.feature),
      need.equals,
      now,
    );
    return !off && share > 0 && broken ? [environment] : [];
  });

function RelationsOf({ project }: { project: Project }) {
  const { loaded } = useDefinitions(project.name);
  const states =
    useStates(
      project.name,
      project.environments.map(({ name }) => name),
    ).value ?? [];
  const link = (feature: string) => (
    <RouterLink
      className={nameLink}
      href={projectHref(project.name, `/features/${encodeURIComponent(feature)}`)}
    >
      {feature}
    </RouterLink>
  );
  return (
    <Show loaded={loaded}>
      {({ definitions: { features } }) => {
        const all = Object.entries(features);
        const needs = all.flatMap(([feature, { requires = [] }]) =>
          requires.length ? [{ feature, requires }] : [],
        );
        const neededBy = groupBy(
          needs.flatMap(({ feature, requires }) =>
            requires.map((one) => ({ by: feature, feature: one.feature, equals: one.equals })),
          ),
          ({ feature }) => feature,
        );
        const groups = groupBy(
          all.flatMap(([feature, { group }]) => (group ? [{ feature, ...group }] : [])),
          ({ name }) => name,
        );
        if (needs.length === 0 && groups.size === 0)
          return (
            <Nothing icon={<WorkflowIcon />} title="No relations">
              <p>In the form of a feature, state what it needs, or the exclusion group it is in.</p>
              <RouterLink href={projectHref(project.name, '/features')}>Features</RouterLink>
            </Nothing>
          );
        return (
          <>
            {needs.length > 0 && (
              <Section
                title="What a feature needs"
                hint="It is unavailable to everybody for whom another feature does not have the stated value."
                flush
              >
                <List aria-label="What a feature needs">
                  {needs.map(({ feature, requires }) => (
                    <ListItem key={feature} className="text-sm">
                      <div>{link(feature)}</div>
                      {requires.map((need) => {
                        const broken = brokenIn(features, states, feature, need);
                        return (
                          <div key={need.feature} className="flex flex-col items-start gap-1">
                            <Muted>
                              needs {link(need.feature)} to be {say(need.equals)}
                            </Muted>
                            {broken.length > 0 && (
                              <Badge variant="warning" className="h-auto whitespace-normal">
                                Nobody gets it in {broken.join(', ')}, because {need.feature} is
                                never {say(need.equals)} there
                              </Badge>
                            )}
                          </div>
                        );
                      })}
                    </ListItem>
                  ))}
                </List>
              </Section>
            )}
            {neededBy.size > 0 && (
              <Section
                title="What depends on a feature"
                hint="Look here before you switch one off. The others go with it."
                flush
              >
                <List aria-label="What depends on a feature">
                  {[...neededBy].map(([feature, users]) => (
                    <ListItem key={feature} className="text-sm">
                      <div>{link(feature)}</div>
                      {users.map(({ by, equals }) => (
                        <Muted key={by}>
                          {link(by)} needs it to be {say(equals)}
                        </Muted>
                      ))}
                    </ListItem>
                  ))}
                </List>
              </Section>
            )}
            {[...groups].map(([name, members]) => (
              <Section
                key={name}
                title={`Exclusion group ${name}`}
                hint="Only one of these is active for one person. If several would be, the one further up wins, and the others are unavailable."
                flush
              >
                <List ordered aria-label={`Exclusion group ${name}`}>
                  {members
                    .toSorted((a, b) => b.priority - a.priority)
                    .map(({ feature, priority, activeVariants }, i) => (
                      <ListItem
                        key={feature}
                        className="flex-row flex-wrap items-center justify-between gap-3 text-sm"
                      >
                        <div className="min-w-0">
                          {i + 1}. {link(feature)}
                          {activeVariants && (
                            <Muted>Active with {activeVariants.map(say).join(', ')}</Muted>
                          )}
                        </div>
                        <Badge variant="secondary">Priority {priority}</Badge>
                      </ListItem>
                    ))}
                </List>
              </Section>
            ))}
          </>
        );
      }}
    </Show>
  );
}

export function Relations() {
  return (
    <>
      <PageHeader description="Features that need each other, and features that exclude each other.">
        Relations
      </PageHeader>
      <WithProject>{(project) => <RelationsOf key={project.name} project={project} />}</WithProject>
    </>
  );
}
