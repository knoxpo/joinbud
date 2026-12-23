// Release pipelines: the way of a value to everyone, and the releases that are on it.

import { array, field, form, group, type NodeFor } from '@joinbud/forms';
import type { FeatureManifest } from '@joinbud/gate';
import { useInject, useSignalValue } from '@joinbud/react';
import { RouterLink } from '@joinbud/react/router';
import { Badge } from '@joinbud/ui/badge';
import { Button } from '@joinbud/ui/button';
import { CheckField, Choice, SelectField, TextField } from '@joinbud/ui/form-fields';
import { FieldGrid, List, ListItem, Muted, PageHeader, Section } from '@joinbud/ui/page';
import { SuggestField } from '@joinbud/ui/suggest';
import {
  CheckIcon,
  CircleDotIcon,
  CircleIcon,
  CircleXIcon,
  PlusIcon,
  RocketIcon,
  Trash2Icon,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { controlPath, type Project, Session, useLoad } from './api.ts';
import { Value } from './feature.tsx';
import {
  Ask,
  Create,
  Form,
  Nothing,
  nameLink,
  need,
  Problem,
  reading,
  Show,
  useAction,
  useForm,
} from './kit.tsx';
import { measureName } from './measure.ts';
import { WithProject } from './overview.tsx';
import {
  InputError,
  identityNames,
  otherValue,
  own,
  readNumber,
  readValue,
  say,
  time,
} from './policy.ts';
import { useDefinitions } from './project.tsx';
import {
  overAt,
  type Pipeline,
  type PipelineStep,
  type Release,
  sayGate,
  sayTo,
  sayWhy,
  stateOf,
} from './release.ts';
import { scopeHref } from './scope.tsx';
import { unlessDenied } from './usage.tsx';
import { orNothing } from './words.ts';

const pathOf = (project: string, part: string) =>
  `/admin/projects/${encodeURIComponent(project)}/${part}`;
const text = () => field<string>();

interface StepInput {
  environment: string;
  to: string;
  percent: string;
  segment: string;
  hours: string;
  person: boolean;
}
interface Input {
  name: string;
  identity: string;
  steps: StepInput[];
}
const stepNode = group({
  environment: text(),
  to: text(),
  percent: text(),
  segment: text(),
  hours: text(),
  person: field<boolean>(),
});

const inputOf = ({ environment, to, hours, person }: PipelineStep): StepInput => ({
  environment,
  to: to === 'everyone' ? to : 'segment' in to ? 'segment' : 'share',
  percent: typeof to === 'object' && 'shareBps' in to ? String(to.shareBps / 100) : '',
  segment: typeof to === 'object' && 'segment' in to ? to.segment : '',
  hours: hours ? String(hours) : '',
  person,
});

function readStep(input: StepInput, path: readonly (string | number)[]): PipelineStep {
  let to: PipelineStep['to'] = 'everyone';
  if (input.to === 'segment') {
    if (!input.segment.trim())
      throw new InputError([...path, 'segment'], 'Enter the name of a segment.');
    to = { segment: input.segment.trim() };
  } else if (input.to === 'share') {
    const shareBps = Math.round(readNumber(input.percent, [...path, 'percent']) * 100);
    if (shareBps < 1 || shareBps > 9_999)
      throw new InputError([...path, 'percent'], 'Enter a percentage above 0 and below 100.');
    to = { shareBps };
  }
  const hours = input.hours.trim() ? readNumber(input.hours, [...path, 'hours']) : 0;
  if (!Number.isInteger(hours) || hours < 0 || hours > 8_760)
    throw new InputError([...path, 'hours'], 'Enter whole hours, up to 8,760, which is a year.');
  return { environment: input.environment, to, hours, person: input.person };
}

/** Segments that a step can name, from wherever this person may read. */
function useSegments({ name, environments, sharedSegments }: Project) {
  const session = useInject(Session);
  const places = [...environments, ...(sharedSegments ? [sharedSegments] : [])];
  return (
    useLoad(`segments of ${name}`, async () => {
      const all = await Promise.all(
        places.map(async ({ name: environment }) => {
          const path = `${controlPath({ project: name, environment })}/config`;
          const config = await session
            .send<{ segments?: object }>('GET', path)
            .catch(unlessDenied)
            .catch(orNothing);
          return Object.keys(config?.segments ?? {});
        }),
      );
      return [...new Set(all.flat())].sort();
    }).value ?? []
  );
}

function PipelineForm({
  project,
  pipeline,
  taken,
  saved,
}: {
  project: Project;
  pipeline?: Pipeline;
  taken: readonly string[];
  saved: () => Promise<unknown>;
}) {
  const session = useInject(Session);
  const segments = useSegments(project);
  const environments = project.environments.map(({ name }) => name);
  const usual = (environment: string, to: PipelineStep['to'], hours = 0): StepInput =>
    inputOf({ environment, to, hours, person: false });
  const last = environments.at(-1) ?? '';
  const model = useForm(() =>
    form({
      structure: group({ name: text(), identity: text(), steps: array(stepNode) }),
      initialValue: (): Input => ({
        name: pipeline?.name ?? '',
        identity: pipeline?.identity ?? 'subjectId',
        steps: pipeline?.steps.map(inputOf) ?? [
          usual(last, { shareBps: 1_000 }, 24),
          usual(last, { shareBps: 5_000 }, 24),
          usual(last, 'everyone'),
        ],
      }),
      mode: 'submit',
      schema: reading((input: Input) => {
        need(input, 'name');
        const name = input.name.trim();
        if (!measureName.test(name))
          throw new InputError(['name'], 'Use letters, digits, - and _, without spaces.');
        if (!pipeline && taken.includes(name))
          throw new InputError(['name'], 'A pipeline with this name exists.');
        const steps = input.steps.map((step, i) => readStep(step, ['steps', i]));
        return { name, body: { identity: input.identity, steps } };
      }),
    }),
  );
  const { fields } = model;
  const steps = useSignalValue(fields.steps.controls);
  return (
    <Form
      model={model}
      submit="Save pipeline"
      save={async ({ name, body }) => {
        const path = pathOf(
          project.name,
          `pipelines/${encodeURIComponent(pipeline?.name ?? name)}`,
        );
        await session.send('PUT', path, body);
        await saved();
      }}
    >
      {!pipeline && <TextField node={fields.name} label="Name" hint="Such as careful." />}
      <SelectField
        node={fields.identity}
        label="Shares count"
        options={Object.entries(identityNames)}
        hint="Whoever is in stays in while the share grows."
      />
      <ol className="flex flex-col gap-4" aria-label="Steps">
        {steps.map((item, i) => (
          <li key={item.id} className="flex flex-col gap-4 rounded-lg border p-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-medium">Step {i + 1}</h3>
              {steps.length > 1 && (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove step ${i + 1}`}
                  onClick={() => fields.steps.remove(item.id, { source: 'user' })}
                >
                  <Trash2Icon />
                </Button>
              )}
            </div>
            <StepFields node={item.fields} {...{ environments, segments }} />
          </li>
        ))}
      </ol>
      <Button
        variant="outline"
        size="sm"
        className="self-start"
        onClick={() => fields.steps.add(usual(last, 'everyone'), { source: 'user' })}
      >
        <PlusIcon />
        Add step
      </Button>
    </Form>
  );
}

function StepFields({
  node,
  environments,
  segments,
}: {
  node: NodeFor<typeof stepNode>['fields'];
  environments: readonly string[];
  segments: readonly string[];
}) {
  const to = useSignalValue(node.to.value);
  return (
    <>
      <FieldGrid>
        <SelectField node={node.environment} label="Environment" options={environments} />
        <SelectField
          node={node.to}
          label="Give it to"
          options={[
            ['share', 'A share of people'],
            ['segment', 'A segment'],
            ['everyone', 'Everyone'],
          ]}
        />
        {to === 'share' && <TextField node={node.percent} label="Percent" inputMode="decimal" />}
        {to === 'segment' && <SuggestField node={node.segment} label="Segment" known={segments} />}
        <TextField node={node.hours} label="Then wait hours (optional)" inputMode="decimal" />
      </FieldGrid>
      <CheckField node={node.person} label="Then somebody has to continue it" />
    </>
  );
}

const Steps = ({ steps }: { steps: readonly PipelineStep[] }) => (
  <ol className="ml-4 list-decimal text-sm text-muted-foreground">
    {steps.map((step, i) => (
      // biome-ignore lint/suspicious/noArrayIndexKey: The place is what tells equal steps apart.
      <li key={i}>
        {step.environment}: {sayTo(step)}
        {sayGate(step) && `, ${sayGate(step)}`}
      </li>
    ))}
  </ol>
);

const marks = {
  done: [<CheckIcon key="done" />, 'Done'],
  now: [<CircleDotIcon key="now" />, 'Now'],
  stopped: [<CircleXIcon key="stopped" />, 'Stopped here'],
  later: [<CircleIcon key="later" />, 'Later'],
} as const;

function Progress({ release, project }: { release: Release; project: string }) {
  const { steps, stage, draftId } = release;
  return (
    <ol className="flex flex-col gap-2 text-sm" aria-label={`Steps of ${release.feature}`}>
      {steps.map((step, i) => {
        const state = stateOf(release, i);
        const [icon, name] = marks[state];
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: The place is what tells equal steps apart.
          <li key={i} className="flex gap-2 [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0">
            {icon}
            <span className={state === 'later' ? 'text-muted-foreground' : undefined}>
              <span className="sr-only">{name}: </span>
              {step.environment}, {sayTo(step)}
              {state === 'now' && (
                <span className="block text-muted-foreground">
                  {stage === 'review' && draftId ? (
                    <>
                      Waits for its{' '}
                      <RouterLink
                        className="underline underline-offset-4"
                        href={scopeHref(
                          { project, environment: step.environment },
                          `change-requests/${encodeURIComponent(draftId)}`,
                        )}
                      >
                        change request
                      </RouterLink>
                    </>
                  ) : stage === 'person' ? (
                    'Waits for somebody to continue it'
                  ) : (
                    `Goes on ${time(overAt(release))}, if nothing goes wrong`
                  )}
                </span>
              )}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** What somebody may do, by environment. */
function useAccess({ name, environments }: Project) {
  const session = useInject(Session);
  const { value = {} } = useLoad(`access ${name}`, async () => {
    const all = environments.map(async ({ name: environment }) => {
      const parts = [name, environment].map(encodeURIComponent).join('/');
      return [environment, await session.send<string[]>('GET', `/admin/access/${parts}`)] as const;
    });
    return Object.fromEntries(await Promise.all(all));
  });
  return (environment: string | undefined, permission: string) =>
    environment !== undefined && Boolean(own(value, environment)?.includes(permission));
}

function RunningRelease({
  release,
  project,
  may,
  reload,
}: {
  release: Release;
  project: Project;
  may: ReturnType<typeof useAccess>;
  reload: () => Promise<void>;
}) {
  const session = useInject(Session);
  const me = useSignalValue(session.user)?.name;
  const { busy, error, run } = useAction();
  const { steps, step, stage, feature } = release;
  const here = steps[step]?.environment;
  const next = steps[step + 1]?.environment ?? here;
  const path = pathOf(project.name, `releases/${release.id}`);
  return (
    <>
      <Progress release={release} project={project.name} />
      <div className="flex flex-wrap gap-2">
        {stage === 'person' && may(next, 'publish') && (
          <Button
            disabled={busy}
            onClick={() =>
              run(async () => {
                await session.send('POST', `${path}/continue`);
                await reload();
              })
            }
          >
            Continue
          </Button>
        )}
        {(may(here, 'publish') || (release.by === me && may(here, 'draft'))) && (
          <Ask
            label="Stop"
            title={`Stop the release of ${feature}`}
            act={async (reason) => {
              await session.send('POST', `${path}/stop`, { reason });
              await reload();
            }}
          >
            <p>Whoever has the value keeps it. To take it back, roll back the environment.</p>
          </Ask>
        )}
      </div>
      <Problem error={error} />
    </>
  );
}

function StartForm({
  project,
  manifest,
  feature,
  pipelines,
  started,
}: {
  project: Project;
  manifest: FeatureManifest;
  feature: string;
  pipelines: readonly Pipeline[];
  started: () => Promise<unknown>;
}) {
  const session = useInject(Session);
  const definition = own(manifest.features, feature);
  if (!definition) throw new Error(`no feature ${feature}`);
  const model = useForm(() =>
    form({
      structure: group({ pipeline: text(), value: text() }),
      initialValue: () => ({ pipeline: pipelines[0]?.name ?? '', value: otherValue(definition) }),
      mode: 'submit',
      schema: reading((input: { pipeline: string; value: string }) => ({
        feature,
        pipeline: input.pipeline,
        value: readValue(definition, input.value, ['value']),
      })),
    }),
  );
  const chosen = useSignalValue(model.fields.pipeline.value);
  const steps = pipelines.find(({ name }) => name === chosen)?.steps ?? [];
  return (
    <Form
      model={model}
      submit="Start release"
      save={async (body) => {
        await session.send('POST', pathOf(project.name, 'releases'), body);
        await started();
      }}
    >
      <Value definition={definition} node={model.fields.value} label="Value to release" />
      <SelectField
        node={model.fields.pipeline}
        label="Pipeline"
        options={pipelines.map(({ name }) => name)}
      />
      <Steps steps={steps} />
      <Muted>
        Each step is a change request of yours. It is published at once where nobody has to approve
        it, and you may publish. The release stops when the feature becomes unhealthy or somebody
        else changes it.
      </Muted>
    </Form>
  );
}

function StartRelease({
  project,
  pipelines,
  busy,
  started,
}: {
  project: Project;
  pipelines: readonly Pipeline[];
  /** Features that have a release already. */
  busy: readonly string[];
  started: () => Promise<unknown>;
}) {
  const manifest = useDefinitions(project.name).loaded.value?.definitions;
  const features = Object.keys(manifest?.features ?? {}).filter((key) => !busy.includes(key));
  const [chosen, setChosen] = useState('');
  const feature = features.includes(chosen) ? chosen : features[0];
  if (!manifest || feature === undefined) return null;
  return (
    <Create label="Start release" hint="Brings a value to more and more people." tone="default">
      <div className="border-b p-6">
        <Choice label="Feature" options={features} value={feature} onChange={setChosen} />
      </div>
      <StartForm key={feature} {...{ project, manifest, feature, pipelines, started }} />
    </Create>
  );
}

function PipelinesOf({ project }: { project: Project }) {
  const session = useInject(Session);
  const at = (part: string) => pathOf(project.name, part);
  const pipelines = useLoad(at('pipelines'), () =>
    session.send<readonly Pipeline[]>('GET', at('pipelines')),
  );
  const releases = useLoad(at('releases'), () =>
    session.send<readonly Release[]>('GET', at('releases')),
  );
  const may = useAccess(project);
  const { reload } = releases;
  const running = releases.value?.filter(({ status }) => status === 'running') ?? [];
  const ended = releases.value?.filter(({ status }) => status !== 'running') ?? [];
  // The server moves releases on by itself.
  const watched = running.length > 0;
  useEffect(() => {
    if (!watched) return;
    const timer = setInterval(() => void reload(), 10_000);
    return () => clearInterval(timer);
  }, [watched, reload]);
  // Whoever may propose nothing anywhere cannot start one either.
  const starts = project.environments.some(({ name }) => may(name, 'draft'));
  const about = {
    project,
    taken: (pipelines.value ?? []).map(({ name }) => name),
    saved: pipelines.reload,
  };
  const create = project.defines && (
    <Create
      label="New pipeline"
      hint="Steps that a release goes through, one after the other."
      tone={pipelines.value?.length ? 'outline' : 'default'}
    >
      <PipelineForm {...about} />
    </Create>
  );
  return (
    <Show loaded={pipelines}>
      {(list) =>
        list.length === 0 ? (
          <Nothing icon={<RocketIcon />} title="No pipelines">
            <p>
              A pipeline says how a new value reaches everyone, such as 10% of people first, half of
              them a day later, and then all.
            </p>
            {create}
          </Nothing>
        ) : (
          <>
            <Section
              title="Releases"
              hint="They go on by themselves, and stop when something is not as expected."
              actions={
                starts && (
                  <StartRelease
                    project={project}
                    pipelines={list}
                    busy={running.map(({ feature }) => feature)}
                    started={reload}
                  />
                )
              }
              flush
            >
              <Show loaded={releases}>
                {() => (
                  <List aria-label="Running releases">
                    {running.length === 0 && (
                      <ListItem>
                        <Muted>No release is running.</Muted>
                      </ListItem>
                    )}
                    {running.map((release) => (
                      <ListItem key={release.id} className="gap-3">
                        <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                          {release.feature} to {say(release.value)}
                          <Badge variant="outline">{release.pipeline}</Badge>
                        </p>
                        <Muted>
                          Started by {release.by}, {time(release.startedMs)}
                        </Muted>
                        <RunningRelease {...{ release, project, may, reload }} />
                      </ListItem>
                    ))}
                  </List>
                )}
              </Show>
            </Section>
            {ended.length > 0 && (
              <Section title="Earlier releases" flush>
                <List aria-label="Earlier releases">
                  {ended.map((release) => (
                    <ListItem key={release.id}>
                      <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                        {release.feature} to {say(release.value)}
                        <Badge variant={release.status === 'done' ? 'secondary' : 'outline'}>
                          {release.status === 'done' ? 'Finished' : 'Stopped'}
                        </Badge>
                        <Badge variant="outline">{release.pipeline}</Badge>
                      </p>
                      {release.status === 'stopped' && (
                        <p className="text-sm">{sayWhy(release)}</p>
                      )}
                      <Muted>
                        Started by {release.by}, ended {time(release.endedMs ?? release.startedMs)}
                      </Muted>
                      {release.status === 'stopped' && (
                        <Progress release={release} project={project.name} />
                      )}
                    </ListItem>
                  ))}
                </List>
              </Section>
            )}
            <Section title="Pipelines" actions={create} flush>
              <List aria-label="Pipelines">
                {list.map((pipeline) => (
                  <ListItem
                    key={pipeline.name}
                    className="flex-row flex-wrap items-start justify-between gap-3"
                  >
                    <div className="flex min-w-0 flex-1 basis-56 flex-col gap-2">
                      <p className="text-sm font-medium">{pipeline.name}</p>
                      <Steps steps={pipeline.steps} />
                    </div>
                    {project.defines && (
                      <div className="flex gap-2">
                        <Create label={`Edit ${pipeline.name}`} title={pipeline.name} plain="Edit">
                          <PipelineForm {...about} pipeline={pipeline} />
                        </Create>
                        <Ask
                          label="Remove"
                          title={`Remove ${pipeline.name}`}
                          reason={null}
                          tone="destructive"
                          act={async () => {
                            await session.send(
                              'DELETE',
                              at(`pipelines/${encodeURIComponent(pipeline.name)}`),
                            );
                            await pipelines.reload();
                          }}
                        >
                          <p>Releases that already use it keep a copy and go on.</p>
                        </Ask>
                      </div>
                    )}
                  </ListItem>
                ))}
              </List>
            </Section>
          </>
        )
      }
    </Show>
  );
}

export function Pipelines() {
  return (
    <>
      <PageHeader description="Bring new values to more and more people, step by step.">
        Pipelines
      </PageHeader>
      <WithProject>{(project) => <PipelinesOf key={project.name} project={project} />}</WithProject>
    </>
  );
}

/** Says on the page of a feature that a release is on its way, because a change would stop it. */
export function ReleaseNote({ project, feature }: { project: string; feature: string }) {
  const session = useInject(Session);
  const path = pathOf(project, 'releases');
  const { value = [] } = useLoad(`${path} ${feature}`, () =>
    session.send<readonly Release[]>('GET', path),
  );
  const release = value.find((one) => one.feature === feature && one.status === 'running');
  if (!release) return null;
  return (
    <Muted>
      A{' '}
      <RouterLink className={nameLink} href={`/p/${encodeURIComponent(project)}/pipelines`}>
        release
      </RouterLink>{' '}
      brings {say(release.value)} to more and more people. It stops when you change this feature.
    </Muted>
  );
}
