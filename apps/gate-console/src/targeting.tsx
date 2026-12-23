// Who gets what: attributes, capabilities, and all rules that depend on them.
import { RouterLink, useRoute } from '@joinbud/react/router';
import { Badge } from '@joinbud/ui/badge';
import { Card } from '@joinbud/ui/card';
import { Choice } from '@joinbud/ui/form-fields';
import { List, ListItem, Muted, PageHeader, RowIcon } from '@joinbud/ui/page';
import { CpuIcon, RouteIcon } from 'lucide-react';
import { type ReactNode, useState } from 'react';

import { own } from './feature.tsx';
import { Rollout } from './features.tsx';
import { Nothing, nameLink, Show } from './kit.tsx';
import { useStates, WithProject } from './overview.tsx';
import { attributeNames, attributesIn, describe, say, summarize } from './policy.ts';
import { useDefinitions } from './project.tsx';
import { projectHref, scopeHref } from './scope.tsx';

const tabs = [
  ['', 'Attributes'],
  ['/capabilities', 'Capabilities'],
  ['/rules', 'Rules'],
] as const;

/** The pages about targeting have addresses of their own, so their tabs are links. */
export function Targeting({
  description,
  actions,
  children,
}: {
  description: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const project = useRoute().match.params.project ?? '';
  return (
    <>
      <PageHeader description={description} actions={actions}>
        Targeting
      </PageHeader>
      <nav aria-label="Targeting" className="-mt-3 flex gap-1 border-b">
        {tabs.map(([path, name]) => (
          <RouterLink
            key={path}
            href={projectHref(project, `/targeting${path}`)}
            className="-mb-px rounded-t-md border-b-2 border-transparent px-3 py-2 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-[current=page]:border-foreground aria-[current=page]:font-medium aria-[current=page]:text-foreground"
          >
            {name}
          </RouterLink>
        ))}
      </nav>
      {children}
    </>
  );
}

const featureLink = (project: string, feature: string) => (
  <RouterLink
    className={nameLink}
    href={projectHref(project, `/features/${encodeURIComponent(feature)}`)}
  >
    {feature}
  </RouterLink>
);

export function Capabilities() {
  const project = useRoute().match.params.project ?? '';
  const { loaded } = useDefinitions(project);
  return (
    <Targeting description="What an application has to be able to do before it gets a feature, such as webgpu. Your application states its capabilities when it asks.">
      <Show loaded={loaded}>
        {({ definitions }) => {
          const found = new Map<string, { feature: string; text: string }[]>();
          const add = (name: string, feature: string, text: string) =>
            found.set(name, [...(found.get(name) ?? []), { feature, text }]);
          for (const [key, definition] of Object.entries(definitions.features)) {
            const safe = say(definition.safeDefault);
            for (const name of definition.requiredCapabilities ?? [])
              add(name, key, `is unavailable without it, so they get ${safe}`);
            if (definition.kind === 'variant')
              for (const [variant, needs] of Object.entries(definition.variantMetadata ?? {}))
                for (const name of needs.requiredCapabilities ?? [])
                  add(name, key, `gives ${safe} instead of ${say(variant)} without it`);
          }
          if (found.size === 0)
            return (
              <Nothing icon={<CpuIcon />} title="No feature needs a capability">
                <p>State one in the form of a feature, under Capabilities.</p>
                <RouterLink href={projectHref(project, '/features')}>Features</RouterLink>
              </Nothing>
            );
          return (
            <Card className="py-0" data-flush>
              <List aria-label="Capabilities">
                {[...found].sort().map(([name, places]) => (
                  <ListItem key={name} className="flex-row items-start gap-3">
                    <RowIcon>
                      <CpuIcon />
                    </RowIcon>
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className="text-sm font-medium">{name}</span>
                      {places.map(({ feature, text }) => (
                        <Muted key={`${feature} ${text}`}>
                          {featureLink(project, feature)} {text}
                        </Muted>
                      ))}
                    </div>
                  </ListItem>
                ))}
              </List>
            </Card>
          );
        }}
      </Show>
    </Targeting>
  );
}

function RuleList({ project, environments }: { project: string; environments: readonly string[] }) {
  const loaded = useStates(project, environments);
  const [environment, setEnvironment] = useState('');
  const [attribute, setAttribute] = useState('');
  return (
    <Show loaded={loaded}>
      {(states) => {
        const now = Date.now();
        const all = states.flatMap(([name, state]) =>
          Object.entries(state?.newest?.content ?? {}).flatMap(([feature, policy]) => {
            const definition = own(state?.manifest.features ?? {}, feature);
            const kill = own(state?.newest?.kills ?? {}, feature);
            return definition
              ? [{ name, feature, policy, definition, kill, uses: attributesIn(policy) }]
              : [];
          }),
        );
        const attributes = [...new Set(all.flatMap(({ uses }) => uses))].sort();
        const shown = all.filter(
          (one) =>
            (!environment || one.name === environment) &&
            (!attribute || one.uses.includes(attribute)),
        );
        if (all.length === 0)
          return (
            <Nothing icon={<RouteIcon />} title="No rules are published">
              <p>Open a feature in an environment to write the first one.</p>
              <RouterLink href={projectHref(project, '/environments')}>Environments</RouterLink>
            </Nothing>
          );
        return (
          <>
            <search className="-mb-4 flex flex-wrap gap-2">
              <Choice
                label="Environment"
                hideLabel
                className="w-48"
                value={environment}
                onChange={setEnvironment}
                options={[['', 'All environments'], ...environments]}
              />
              <Choice
                label="Depends on"
                hideLabel
                className="w-56"
                value={attribute}
                onChange={setAttribute}
                options={[
                  ['', 'Any attribute or none'],
                  ...attributes.map(
                    (name) => [name, `Uses ${attributeNames[name] ?? name}`] as const,
                  ),
                ]}
              />
            </search>
            {shown.length === 0 && <Muted>No rule matches.</Muted>}
            {shown.length > 0 && (
              <Card className="py-0" data-flush>
                <List aria-label="Rules">
                  {shown.map(({ name, feature, policy, definition, kill }) => (
                    <ListItem key={`${name} ${feature}`}>
                      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                        <span className="flex min-w-0 flex-wrap items-center gap-2">
                          <RouterLink
                            className={nameLink}
                            aria-label={`${feature} in ${name}`}
                            href={scopeHref(
                              { project, environment: name },
                              `features/${encodeURIComponent(feature)}`,
                            )}
                          >
                            {feature}
                          </RouterLink>
                          <Badge variant="secondary">{name}</Badge>
                        </span>
                        <span className="text-sm">
                          <Rollout summary={summarize(definition, policy, kill, now)} />
                        </span>
                      </div>
                      <ul className="flex flex-col gap-1 text-sm text-muted-foreground">
                        {describe(policy).map((line) => (
                          <li key={line}>{line}</li>
                        ))}
                      </ul>
                    </ListItem>
                  ))}
                </List>
              </Card>
            )}
          </>
        );
      }}
    </Show>
  );
}

export function Rules() {
  return (
    <Targeting description="Every published rule in one place. They are changed where the feature is, in its environment.">
      <WithProject>
        {({ name, environments }) => (
          <RuleList key={name} project={name} environments={environments.map((one) => one.name)} />
        )}
      </WithProject>
    </Targeting>
  );
}
