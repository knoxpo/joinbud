// Features that users switch on or off for themselves.
import type { FeatureDefinition } from '@joinbud/gate';
import { type LabsFeature, listLabs } from '@joinbud/gate/labs';
import { useInject } from '@joinbud/react';
import { RouterLink } from '@joinbud/react/router';
import { Badge } from '@joinbud/ui/badge';
import { Button } from '@joinbud/ui/button';
import { Card } from '@joinbud/ui/card';
import { Choice } from '@joinbud/ui/form-fields';
import { Facts, List, ListItem, Muted, PageHeader, RowIcon, Section } from '@joinbud/ui/page';
import { FlaskConicalIcon } from 'lucide-react';
import { type SubmitEvent, useState } from 'react';
import { type Project, Session } from './api.ts';
import { Rollout } from './features.tsx';
import { Nothing, nameLink, Problem, Show, useAction } from './kit.tsx';
import { type State, useStates, WithProject } from './overview.tsx';
import { PersonFields, readPerson } from './person.tsx';
import { own, say, sayCondition, summarize } from './policy.ts';
import { useDefinitions } from './project.tsx';
import { inEffect } from './repeats.ts';
import { projectHref } from './scope.tsx';
import { loadSetup, scopeFor } from './trial.ts';
import { sayReason } from './words.ts';

type Labs = NonNullable<FeatureDefinition['labs']>;

const sayWho = ({ channels, eligibility }: Labs) =>
  [
    ...(channels ? [`in ${channels.join(', ')}`] : []),
    ...(eligibility ? [`if ${sayCondition(eligibility)}`] : []),
  ].join(', ') || 'Everybody';

function Lab({
  project,
  feature,
  definition,
  labs,
  states,
}: {
  project: string;
  feature: string;
  definition: FeatureDefinition;
  labs: Labs;
  states: readonly (readonly [string, State | undefined])[] | undefined;
}) {
  return (
    <ListItem className="flex-row items-start gap-3">
      <RowIcon>
        <FlaskConicalIcon />
      </RowIcon>
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <div className="flex flex-col gap-1">
          <span className="flex flex-wrap items-center gap-2">
            <RouterLink
              className={nameLink}
              href={projectHref(project, `/features/${encodeURIComponent(feature)}`)}
            >
              {labs.label}
            </RouterLink>
            {definition.lifecycle && <Badge variant="secondary">{definition.lifecycle}</Badge>}
            {labs.graduated && <Badge variant="secondary">Finished, not listed</Badge>}
            {!labs.graduated && (definition.visibility ?? 'server-only') === 'server-only' && (
              <Badge variant="warning">Not listed, because it stays on the server</Badge>
            )}
          </span>
          <Muted>
            {feature}
            {labs.description && `: ${labs.description}`}
          </Muted>
        </div>
        <Facts
          facts={[
            ['Who may choose', sayWho(labs)],
            ...(states ?? []).flatMap(([environment, state]) =>
              state
                ? [
                    [
                      `Without a choice, in ${environment}`,
                      <Rollout
                        key={environment}
                        summary={summarize(
                          definition,
                          own(inEffect(state.newest), feature),
                          own(state.newest?.kills ?? {}, feature),
                          Date.now(),
                        )}
                      />,
                    ] as const,
                  ]
                : [],
            ),
          ]}
        />
      </div>
    </ListItem>
  );
}

/** What a page of the application would show, worked out as the application does it. */
function Preview({ project }: { project: Project }) {
  const session = useInject(Session);
  const { loaded } = useDefinitions(project.name);
  const [environment, setEnvironment] = useState(project.environments[0]?.name ?? '');
  const [list, setList] = useState<readonly LabsFeature[]>();
  const { busy, error, run } = useAction();
  const manifest = loaded.value?.definitions;
  if (!manifest) return null;
  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void run(async () => {
      const person = readPerson(data, manifest);
      const setup = await loadSetup(session.client, { project: project.name, environment }, [
        person.context.tenantId,
      ]);
      setList(listLabs(scopeFor(setup, person)));
    });
  };
  return (
    <Section
      title="Preview"
      hint="Describe somebody, and see the list your application would show them."
    >
      <form onSubmit={submit} className="flex flex-col items-start gap-4">
        <Choice
          label="Environment"
          className="w-full max-w-xs"
          value={environment}
          onChange={setEnvironment}
          options={project.environments.map(({ name }) => name)}
        />
        <PersonFields manifest={manifest} tenants={project.tenants} everything />
        <Problem error={error} />
        <Button type="submit" variant="outline" disabled={busy}>
          Show their list
        </Button>
      </form>
      <div role="status">
        {list?.length === 0 && <p>They have nothing to choose.</p>}
        {list && list.length > 0 && (
          <List className="rounded-lg border px-4" aria-label="Their list">
            {list.map(({ key, label, description, decision, active, editable, preference }) => (
              <ListItem key={key} className="first:pt-4! last:pb-4!">
                <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
                  {label}
                  <Badge variant={active ? 'default' : 'secondary'}>{active ? 'On' : 'Off'}</Badge>
                </span>
                <Muted>{description}</Muted>
                <Muted>
                  They get {say(decision.value)}: {sayReason(decision.reason)}.
                  {preference !== undefined && ` They chose ${say(preference)}.`}
                  {!editable && ' They cannot change it any more.'}
                </Muted>
              </ListItem>
            ))}
          </List>
        )}
      </div>
    </Section>
  );
}

function LabsOf({ project }: { project: Project }) {
  const { loaded } = useDefinitions(project.name);
  const states = useStates(
    project.name,
    project.environments.map(({ name }) => name),
  ).value;
  return (
    <Show loaded={loaded}>
      {({ definitions }) => {
        const all = Object.entries(definitions.features);
        const labs = all.flatMap(([feature, definition]) =>
          definition.labs ? [{ feature, definition, labs: definition.labs }] : [],
        );
        const others = all.filter(([, { labs, authority }]) => !labs && authority?.user);
        return (
          <>
            {labs.length === 0 ? (
              <Nothing icon={<FlaskConicalIcon />} title="Nothing in Labs">
                <p>Offer a feature in Labs in its form. It must be on or off, or have variants.</p>
                <RouterLink href={projectHref(project.name, '/features')}>Features</RouterLink>
              </Nothing>
            ) : (
              <Card className="py-0" data-flush>
                <List aria-label="Labs">
                  {labs.map((lab) => (
                    <Lab key={lab.feature} project={project.name} states={states} {...lab} />
                  ))}
                </List>
              </Card>
            )}
            {others.length > 0 && (
              <Muted>
                Users may also choose {others.map(([key]) => key).join(', ')}, which{' '}
                {others.length === 1 ? 'is' : 'are'} not in Labs. Your application offers{' '}
                {others.length === 1 ? 'it' : 'them'} somewhere else.
              </Muted>
            )}
            {labs.length > 0 && <Preview project={project} />}
          </>
        );
      }}
    </Show>
  );
}

export function LabsPage() {
  return (
    <>
      <PageHeader description="Features that users switch on or off for themselves. Your application stores what they choose. It is not sent to this server.">
        Labs
      </PageHeader>
      <WithProject>{(project) => <LabsOf key={project.name} project={project} />}</WithProject>
    </>
  );
}
