// What tells other systems about this project, and what they tell it.
import { field, form, group } from '@joinbud/forms';
import { useInject, useSignalValue } from '@joinbud/react';
import { RouterLink } from '@joinbud/react/router';
import { Badge } from '@joinbud/ui/badge';
import { Button, buttonVariants } from '@joinbud/ui/button';
import { Card, CardContent } from '@joinbud/ui/card';
import { CheckField, ChecksField, Choice, SelectField, TextField } from '@joinbud/ui/form-fields';
import {
  Actions,
  CopyField,
  Disclosure,
  List,
  ListItem,
  Muted,
  PageHeader,
  Section,
} from '@joinbud/ui/page';
import { useState } from 'react';
import { controlPath, type Project, Projects, Session, useLoad } from './api.ts';
import { SegmentPeek } from './cards.tsx';
import { auditPath, type EntryPage } from './entries.ts';
import { Ask, Create, Form, need, Problem, reading, Show, useAction, useForm } from './kit.tsx';
import { sayMembers } from './members.tsx';
import { WithProject } from './overview.tsx';
import { InputError, time } from './policy.ts';
import { scopeHref, useScope } from './scope.tsx';
import { Elsewhere, isList, sizeOf, tools, useElsewhere } from './segments.tsx';
import { unlessDenied } from './usage.tsx';
import { WarehouseSection } from './warehouse.tsx';
import { hookEvents, memberFailures } from './words.ts';

interface Message {
  readonly event: string;
  readonly atMs: number;
  readonly tries: number;
  readonly nextMs: number | null;
  readonly status: number | null;
  readonly error: string | null;
}
interface Hook {
  readonly id: string;
  readonly name: string;
  /** The rest of the address can be a secret, so the server does not tell it. */
  readonly host: string;
  readonly format: 'json' | 'slack';
  readonly events: readonly string[];
  /** None for all of them. */
  readonly environments: readonly string[];
  readonly active: boolean;
  /** The last ones, newest first. */
  readonly messages: readonly Message[];
}

const formats = { json: 'JSON, signed', slack: 'Text for Slack' } as const;
const arrived = ({ status }: Message) => status !== null && status >= 200 && status < 300;
const sayMessage = (message: Message) => {
  if (arrived(message)) return 'Arrived';
  if (message.tries === 0) return 'Is being sent';
  const why = message.error ?? `the answer was ${message.status}`;
  return message.nextMs === null
    ? `Given up after ${message.tries} tries: ${why}`
    : `Failed, tried again ${time(message.nextMs)}: ${why}`;
};

function HookForm({
  project,
  hook,
  environment,
  path,
  saved,
}: {
  project: Project;
  hook?: Hook;
  /** The one that a new webhook is about. */
  environment?: string;
  path: string;
  saved: (secret?: string) => Promise<unknown>;
}) {
  const session = useInject(Session);
  const model = useForm(() =>
    form({
      structure: group({
        name: field<string>(),
        url: field<string>(),
        format: field<string>(),
        events: field<readonly string[]>(),
        environments: field<readonly string[]>(),
        active: field<boolean>(),
      }),
      initialValue: () => ({
        name: hook?.name ?? '',
        url: '',
        format: hook?.format ?? ('slack' as string),
        events: hook?.events ?? ['change-request.waiting', 'kill-switch', 'publish.failed'],
        environments: hook?.environments ?? (environment ? [environment] : []),
        active: hook?.active ?? true,
      }),
      mode: 'submit',
      schema: reading(
        (input: {
          name: string;
          url: string;
          format: string;
          events: readonly string[];
          environments: readonly string[];
          active: boolean;
        }) => {
          need(input, 'name', ...(hook ? [] : ['url']));
          const url = input.url.trim();
          if (url && !/^https?:\/\/[^/@]+/.test(url))
            throw new InputError(['url'], 'Enter an address that starts with https://.');
          if (input.events.length === 0)
            throw new InputError(['events'], 'Choose at least one event.');
          const { url: _, ...rest } = input;
          return { ...rest, name: input.name.trim(), ...(url ? { url } : {}) };
        },
      ),
    }),
  );
  const { fields } = model;
  return (
    <Form
      model={model}
      submit="Save webhook"
      save={async (body) => {
        const { secret } = hook
          ? await session.send<{ secret?: string }>('PUT', `${path}/${hook.id}`, body)
          : await session.send<{ secret?: string }>('POST', path, body);
        await saved(body.format === 'json' ? secret : undefined);
      }}
    >
      <TextField node={fields.name} label="Name" hint="Such as the channel it writes to." />
      <TextField
        node={fields.url}
        label={hook ? 'New address (optional)' : 'Address'}
        hint={
          hook
            ? `It goes to ${hook.host} now. Leave this empty to keep the address.`
            : 'Slack gives you one when you add an incoming webhook. Treat it like a password.'
        }
      />
      <SelectField node={fields.format} label="Format" options={Object.entries(formats)} />
      <ChecksField node={fields.events} label="Tell about" options={Object.entries(hookEvents)} />
      <ChecksField
        node={fields.environments}
        label="Only in"
        hint="Choose none for all environments."
        options={project.environments.map(({ name }) => [name, name] as const)}
      />
      <CheckField node={fields.active} label="Active" />
    </Form>
  );
}

function TestHook({ path, reload }: { path: string; reload: () => Promise<void> }) {
  const session = useInject(Session);
  const { busy, error, run } = useAction();
  return (
    <>
      <Button
        variant="outline"
        disabled={busy}
        onClick={() =>
          run(async () => {
            await session.send('POST', `${path}/test`);
            // The server sends it a moment later.
            await new Promise((done) => setTimeout(done, 3_000));
            await reload();
          })
        }
      >
        {busy ? 'Sending' : 'Send a test'}
      </Button>
      <Problem error={error} />
    </>
  );
}

/** The webhooks of a project, or those that tell about one environment. */
function Webhooks({ project, environment }: { project: Project; environment?: string }) {
  const session = useInject(Session);
  const [secret, setSecret] = useState<string>();
  const concerns = ({ environments }: Hook) =>
    !environment || environments.length === 0 || environments.includes(environment);
  const path = `/admin/projects/${encodeURIComponent(project.name)}/hooks`;
  const loaded = useLoad(path, () => session.send<readonly Hook[]>('GET', path));
  const saved = async (next?: string) => {
    setSecret(next);
    await loaded.reload();
  };
  const about = { project, path, saved, ...(environment ? { environment } : {}) };
  return (
    <>
      {secret && (
        <Card role="status">
          <CardContent className="flex flex-col gap-4">
            <CopyField label="Secret of the webhook. It is shown only now" text={secret} />
            <Muted>
              The receiver checks the signature of each message with it, as standardwebhooks.com
              describes.
            </Muted>
          </CardContent>
        </Card>
      )}
      <Section
        title="Webhooks"
        hint="The server sends a message to Slack or to any address when something happens."
        actions={
          <Create label="New webhook" tone="default">
            <HookForm {...about} />
          </Create>
        }
        flush
      >
        <Show loaded={loaded}>
          {(all) => (
            <List aria-label="Webhooks">
              {all.filter(concerns).length === 0 && (
                <ListItem>
                  <Muted>Nobody is told yet.</Muted>
                </ListItem>
              )}
              {all.filter(concerns).map((hook) => {
                const [last] = hook.messages;
                return (
                  <ListItem key={hook.id}>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex min-w-0 flex-1 basis-56 flex-col gap-1">
                        <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                          {hook.name}
                          <Badge variant="outline">{formats[hook.format]}</Badge>
                          {!hook.active && <Badge variant="secondary">Off</Badge>}
                        </p>
                        <Muted>
                          To {hook.host}, from {hook.environments.join(', ') || 'all environments'}:{' '}
                          {hook.events.map((event) => hookEvents[event] ?? event).join(', ')}
                        </Muted>
                      </div>
                      <Actions>
                        <TestHook path={`${path}/${hook.id}`} reload={loaded.reload} />
                        <Create label={`Edit ${hook.name}`} title={hook.name} plain="Edit">
                          <HookForm {...about} hook={hook} />
                        </Create>
                        <Ask
                          label="Remove"
                          title={`Remove ${hook.name}`}
                          reason={null}
                          tone="destructive"
                          act={async () => {
                            await session.send('DELETE', `${path}/${hook.id}`);
                            await loaded.reload();
                          }}
                        >
                          <p>Messages that did not arrive yet are not sent any more.</p>
                        </Ask>
                      </Actions>
                    </div>
                    {last && !arrived(last) && last.tries > 0 && (
                      <p className="text-sm text-destructive">{sayMessage(last)}</p>
                    )}
                    {last && (
                      <Disclosure title="Last messages">
                        <ul className="flex flex-col gap-1 text-sm">
                          {hook.messages.map((message) => (
                            <li key={`${message.atMs} ${message.event}`}>
                              {time(message.atMs)}: {hookEvents[message.event] ?? 'Test'}.{' '}
                              {sayMessage(message)}
                            </li>
                          ))}
                        </ul>
                      </Disclosure>
                    )}
                  </ListItem>
                );
              })}
            </List>
          )}
        </Show>
      </Section>
    </>
  );
}

function Monitoring({ project, only }: { project: Project; only?: string }) {
  const names = project.environments.map(({ name }) => name);
  const [environment = '', setEnvironment] = useState(only ?? names[0]);
  const path = controlPath({ project: project.name, environment });
  return (
    <Section
      title="Feature health"
      hint="Your monitoring says when a feature causes trouble. The console shows it, releases stop, and features that you choose are switched off."
    >
      {!only && (
        <Choice label="Environment" options={names} value={environment} onChange={setEnvironment} />
      )}
      <CopyField label="Address for alerts" text={`${location.origin}/api${path}/health`} />
      <Muted>
        Add it as a webhook in Grafana or Alertmanager, with an API key of the role “Monitor” as
        bearer token. Give the alert a label <code>feature</code> with the name of the feature.
        Other tools send{' '}
        <code>{'{ "feature": "search.new", "healthy": false, "reason": "…" }'}</code>.
      </Muted>
    </Section>
  );
}

/** Lists that other tools keep up to date. */
function Cohorts() {
  const { at, can, segments, members, project, environment, href } = useScope();
  const session = useInject(Session);
  const admin = useSignalValue(session.user)?.admin;
  const details = useSignalValue(useInject(Projects).value)?.projects.find(
    ({ name }) => name === project,
  );
  const reviewed = details?.environments.find(({ name }) => name === environment)?.reviewedMembers;
  const elsewhere = useElsewhere();
  const [tool, setTool] = useState<string>(tools[0][0]);
  const [, , how] = tools.find(([path]) => path === tool) ?? tools[0];
  const lists = Object.entries(segments).filter(([, segment]) => isList(segment));
  const path = auditPath(project, [
    ['action', 'segment.members'],
    ['environment', environment],
    ['tenant', ''],
  ]);
  const log = useLoad(path, () => session.send<EntryPage>('GET', path).catch(unlessDenied));
  return (
    <Section
      title="Cohorts"
      hint="Amplitude, Mixpanel, Twilio Segment or your own code can keep the members of a list up to date."
      actions={
        !elsewhere && (
          <RouterLink className={buttonVariants({ variant: 'outline' })} href={href('segments')}>
            Segments
          </RouterLink>
        )
      }
    >
      {elsewhere ? (
        <Elsewhere />
      ) : reviewed ? (
        <Muted>
          Members need a review in this environment, so no other tool can change them. An
          administrator can change that in the settings of the project.
        </Muted>
      ) : lists.length === 0 ? (
        <Muted>
          Create a segment that is a list first. It can start empty, and the tool fills it.
        </Muted>
      ) : (
        <>
          <Choice
            label="Tool"
            className="sm:max-w-xs"
            options={tools.map(([path, name]) => [path, name] as const)}
            value={tool}
            onChange={setTool}
          />
          <Muted>
            {how} The key needs the role Segment sync, which can do nothing else.{' '}
            {admin ? (
              <RouterLink className="underline underline-offset-4" href="/keys">
                Create the key
              </RouterLink>
            ) : (
              'An administrator creates it.'
            )}
          </Muted>
          <List aria-label="Cohorts">
            {lists.map(([name, segment]) => {
              const last = log.value?.entries.find((entry) => entry.segment === name);
              return (
                <ListItem key={name} className="gap-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-sm">
                    <SegmentPeek project={project} environment={environment} segment={name} />
                    <span className="text-muted-foreground">
                      {sayMembers(sizeOf(name, segment, members))}
                      {last && `, changed ${time(last.atMs)}`}
                    </span>
                  </div>
                  {last?.outcome === 'failed' && (
                    <p className="text-sm text-destructive">
                      {memberFailures[last.reason ?? ''] ?? 'New members were refused.'}
                    </p>
                  )}
                  <CopyField
                    label={`Address for ${name}`}
                    text={`${location.origin}/api${controlPath(at)}/segments/${encodeURIComponent(name)}/${tool}`}
                  />
                </ListItem>
              );
            })}
          </List>
          {!can('audit') && (
            <Muted>With the right to read the audit log, you see each change.</Muted>
          )}
        </>
      )}
    </Section>
  );
}

/** What is connected with one environment. */
export function Connections() {
  const { project, environment } = useScope();
  const admin = useSignalValue(useInject(Session).user)?.admin;
  const details = useSignalValue(useInject(Projects).value)?.projects.find(
    ({ name }) => name === project,
  );
  return (
    <>
      <PageHeader description="What other systems tell this environment, and what it tells them.">
        Integrations of {environment}
      </PageHeader>
      <Cohorts />
      {admin ? (
        <WarehouseSection project={project} environment={environment} />
      ) : (
        <Section title="Warehouse">
          <Muted>An administrator of the server connects a data warehouse.</Muted>
        </Section>
      )}
      {details && admin && <Webhooks project={details} environment={environment} />}
      {details && <Monitoring project={details} only={environment} />}
    </>
  );
}

export function Integrations() {
  const admin = useSignalValue(useInject(Session).user)?.admin;
  return (
    <>
      <PageHeader description="Connect this project with the tools you use.">
        Integrations
      </PageHeader>
      <WithProject>
        {(project) => (
          <>
            {admin ? (
              <Webhooks key={project.name} project={project} />
            ) : (
              <Muted>An administrator of the server manages webhooks.</Muted>
            )}
            <Monitoring key={`${project.name} health`} project={project} />
            <Section
              title="Cohorts and warehouse"
              hint="These belong to an environment. Its page Integrations has them."
            >
              <Actions>
                {project.environments.map(({ name }) => (
                  <RouterLink
                    key={name}
                    className={buttonVariants({ variant: 'outline' })}
                    href={scopeHref({ project: project.name, environment: name }, 'integrations')}
                  >
                    {name}
                  </RouterLink>
                ))}
              </Actions>
            </Section>
          </>
        )}
      </WithProject>
    </>
  );
}
