// What tells other systems about this project, and what they tell it.
import { field, form, group } from '@joinbud/forms';
import { useInject, useSignalValue } from '@joinbud/react';
import { Badge } from '@joinbud/ui/badge';
import { Button } from '@joinbud/ui/button';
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
import { controlPath, type Project, Session, useLoad } from './api.ts';
import { Ask, Create, Form, need, Problem, reading, Show, useAction, useForm } from './kit.tsx';
import { WithProject } from './overview.tsx';
import { InputError, time } from './policy.ts';
import { hookEvents } from './words.ts';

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
  path,
  saved,
}: {
  project: Project;
  hook?: Hook;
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
        environments: hook?.environments ?? [],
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

function Webhooks({ project }: { project: Project }) {
  const session = useInject(Session);
  const [secret, setSecret] = useState<string>();
  const path = `/admin/projects/${encodeURIComponent(project.name)}/hooks`;
  const loaded = useLoad(path, () => session.send<readonly Hook[]>('GET', path));
  const saved = async (next?: string) => {
    setSecret(next);
    await loaded.reload();
  };
  const about = { project, path, saved };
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
          {(hooks) => (
            <List aria-label="Webhooks">
              {hooks.length === 0 && (
                <ListItem>
                  <Muted>Nobody is told yet.</Muted>
                </ListItem>
              )}
              {hooks.map((hook) => {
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

function Monitoring({ project }: { project: Project }) {
  const names = project.environments.map(({ name }) => name);
  const [environment = '', setEnvironment] = useState(names[0]);
  const path = controlPath({ project: project.name, environment });
  return (
    <Section
      title="Feature health"
      hint="Your monitoring says when a feature causes trouble. The console shows it, releases stop, and features that you choose are switched off."
    >
      <Choice label="Environment" options={names} value={environment} onChange={setEnvironment} />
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
          </>
        )}
      </WithProject>
    </>
  );
}
