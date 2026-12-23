// People, keys and the journal of the server.
import { field, form, group } from '@joinbud/forms';
import { useInject, useSignalValue } from '@joinbud/react';
import { Badge } from '@joinbud/ui/badge';
import { Button } from '@joinbud/ui/button';
import { Card, CardContent } from '@joinbud/ui/card';
import { CheckField, LabelledField, SelectField, TextField } from '@joinbud/ui/form-fields';
import { Input } from '@joinbud/ui/input';
import {
  Actions,
  CopyField,
  Disclosure,
  FieldGrid,
  List,
  ListItem,
  Muted,
  PageHeader,
  Section,
} from '@joinbud/ui/page';
import { KeyRoundIcon } from 'lucide-react';
import { useState } from 'react';
import {
  type Grant,
  type JournalEntry,
  type Key,
  type Overview,
  type Person,
  Session,
  useLoad,
} from './api.ts';
import { Ask, Form, Nothing, need, Problem, reading, Show, useAction, useForm } from './kit.tsx';
import { InputError, time } from './policy.ts';
import { roleNames, sayAction } from './words.ts';

const text = () => field<string>();
const sayGrant = ({ project, environment, tenant, role }: Grant) =>
  `${roleNames[role]?.split(':')[0] ?? role} in ${project}, ${environment || 'all environments'}${
    tenant === '*' ? ' and all tenants' : tenant && `, tenant ${tenant}`
  }`;

const grantStructure = group({
  project: text(),
  environment: text(),
  tenant: text(),
  role: text(),
});
type GrantFields = ReturnType<typeof grantModel>['fields'];

const grantModel = (overview: Overview, roles: readonly string[], key: boolean) =>
  form({
    structure: grantStructure,
    initialValue: () => {
      const [project] = overview.projects;
      return {
        project: project?.name ?? '',
        environment: key ? (project?.environments[0]?.name ?? '') : '',
        tenant: '',
        role: roles[0] ?? '',
      };
    },
    mode: 'submit',
    schema: reading((input: Grant) => {
      need(input, 'project');
      if (key) need(input, 'environment');
      return input;
    }),
  });

function GrantInputs({
  fields,
  overview,
  roles,
  isKey = false,
}: {
  fields: GrantFields;
  overview: Overview;
  roles: readonly string[];
  isKey?: boolean;
}) {
  const project = useSignalValue(fields.project.value);
  const { environments = [], tenants = [] } =
    overview.projects.find(({ name }) => name === project) ?? {};
  return (
    <FieldGrid className="grid-cols-1 sm:grid-cols-2">
      <SelectField
        node={fields.project}
        label="Project"
        options={overview.projects.map(({ name }) => name)}
      />
      <SelectField
        node={fields.environment}
        label="Environment"
        options={[
          ...(isKey ? [] : [['', 'All environments'] as const]),
          ...environments.map(({ name }) => name),
        ]}
      />
      <SelectField
        node={fields.tenant}
        label="Tenant"
        options={[['', 'The project itself'], ['*', 'The project and all tenants'], ...tenants]}
      />
      <SelectField
        node={fields.role}
        label="Role"
        options={roles.map((role) => [role, roleNames[role] ?? role] as const)}
      />
    </FieldGrid>
  );
}

function PersonItem({
  person,
  overview,
  reload,
}: {
  person: Person;
  overview: Overview;
  reload: () => Promise<void>;
}) {
  const session = useInject(Session);
  const [link, setLink] = useState<string>();
  const { name, admin, disabled, invited, grants } = person;
  const path = `/admin/users/${encodeURIComponent(name)}`;
  const model = useForm(() => grantModel(overview, overview.roles, false));
  const { busy, error, run } = useAction();
  const change = (next: { admin: boolean; disabled: boolean }) =>
    run(async () => {
      await session.send('PUT', path, next);
      await reload();
    });
  return (
    <ListItem>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-medium">{name}</h3>
        {admin && <Badge variant="secondary">administrator</Badge>}
        {disabled && <Badge variant="destructive">disabled</Badge>}
        {invited && <Badge variant="outline">has not signed in yet</Badge>}
      </div>
      <ul className="flex flex-col gap-1 text-sm empty:hidden" aria-label={`Roles of ${name}`}>
        {grants.map((grant) => (
          <li key={sayGrant(grant)} className="flex flex-wrap items-center gap-x-2">
            {sayGrant(grant)}
            <Button
              variant="ghost"
              size="sm"
              className="text-muted-foreground"
              disabled={busy}
              aria-label={`Take the role ${sayGrant(grant)} from ${name}`}
              onClick={() =>
                run(async () => {
                  await session.send('DELETE', `${path}/roles`, grant);
                  await reload();
                })
              }
            >
              Take away
            </Button>
          </li>
        ))}
      </ul>
      {grants.length === 0 && <Muted>No roles.</Muted>}
      <Problem error={error} />
      {link && (
        <CopyField
          label={`Link for ${name}. It is shown only now, and works once`}
          text={location.origin + link}
        />
      )}
      <Disclosure title={`Manage ${name}`}>
        <div className="flex flex-col gap-4 rounded-lg border p-4">
          {overview.projects.length > 0 && (
            <Form
              model={model}
              submit="Give role"
              save={async (grant) => {
                await session.send('POST', `${path}/roles`, grant);
                await reload();
              }}
            >
              <GrantInputs fields={model.fields} overview={overview} roles={overview.roles} />
            </Form>
          )}
          <Actions>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  setLink((await session.send<{ link: string }>('POST', `${path}/link`)).link);
                  await reload();
                })
              }
            >
              New password link
            </Button>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => change({ admin: !admin, disabled })}
            >
              {admin ? 'Remove as administrator' : 'Make administrator'}
            </Button>
            <Button
              variant={disabled ? 'outline' : 'destructive'}
              disabled={busy}
              onClick={() => change({ admin, disabled: !disabled })}
            >
              {disabled ? 'Enable' : 'Disable'}
            </Button>
          </Actions>
        </div>
      </Disclosure>
    </ListItem>
  );
}

function useAdmin<T>(path: string) {
  const session = useInject(Session);
  return useLoad(path, async () => {
    const [list, overview] = await Promise.all([
      session.send<T>('GET', path),
      session.send<Overview>('GET', '/admin/overview'),
    ]);
    return { list, overview };
  });
}

export function People() {
  const session = useInject(Session);
  const loaded = useAdmin<readonly Person[]>('/admin/users');
  const [link, setLink] = useState<{ name: string; link: string }>();
  const model = useForm(() =>
    form({
      structure: group({ name: text(), admin: field<boolean>() }),
      initialValue: () => ({ name: '', admin: false }),
      mode: 'submit',
      schema: reading((input: { name: string; admin: boolean }) => {
        need(input, 'name');
        return input;
      }),
    }),
  );
  return (
    <>
      <PageHeader>People</PageHeader>
      <Section
        title="Add somebody"
        hint="They choose their password with a link that you send them."
      >
        <Form
          model={model}
          submit="Add"
          save={async (value) => {
            const answer = await session.send<{ link: string }>('POST', '/admin/users', value);
            setLink({ name: value.name, link: answer.link });
            model.reset();
            await loaded.reload();
          }}
        >
          <TextField node={model.fields.name} label="Name" />
          <CheckField
            node={model.fields.admin}
            label="Administrator"
            hint="Manages people, keys and projects. Rules still need a role."
          />
        </Form>
        {link && (
          <CopyField
            label={`Link for ${link.name}. It is shown only now, and works once`}
            text={location.origin + link.link}
          />
        )}
      </Section>
      <Section title="Accounts">
        <Show loaded={loaded}>
          {({ list, overview }) => (
            <List aria-label="Accounts">
              {list.map((person) => (
                <PersonItem
                  key={person.name}
                  person={person}
                  overview={overview}
                  reload={loaded.reload}
                />
              ))}
            </List>
          )}
        </Show>
      </Section>
    </>
  );
}

function NewKey({ overview, reload }: { overview: Overview; reload: () => Promise<void> }) {
  const session = useInject(Session);
  const [created, setCreated] = useState<{ key: string; url: string }>();
  const [name, setName] = useState('');
  const model = useForm(() => grantModel(overview, overview.keyRoles, true));
  return (
    <Section
      title="New key"
      hint="Lets an application read its configuration. A key for clients is not a secret, because everybody who has the application can read it."
    >
      <Form
        model={model}
        submit="Create key"
        save={async (grant) => {
          if (!name.trim()) throw new InputError([], 'Enter a name for the key.');
          const { key } = await session.send<{ key: string }>('POST', '/admin/keys', {
            name,
            ...grant,
          });
          const tenant =
            grant.tenant && grant.tenant !== '*'
              ? `/tenants/${encodeURIComponent(grant.tenant)}`
              : '';
          const document = grant.role === 'app-client' ? 'client-config' : 'config';
          const url = `${location.origin}/api/projects/${encodeURIComponent(grant.project)}/environments/${encodeURIComponent(grant.environment)}${tenant}/${document}`;
          setCreated({ key, url });
          setName('');
          await reload();
        }}
      >
        <LabelledField id="key-name" label="Name" hint="Where it is used, for example web shop.">
          <Input id="key-name" value={name} onChange={(event) => setName(event.target.value)} />
        </LabelledField>
        <GrantInputs fields={model.fields} overview={overview} roles={overview.keyRoles} isKey />
      </Form>
      {created && (
        <div role="status" className="flex flex-col gap-4 rounded-lg border p-4">
          <CopyField label="Key. It is shown only now" text={created.key} />
          <CopyField label="Address of the configuration" text={created.url} />
          <Muted>
            Send the key with every request, in the header <code>Authorization: Bearer</code>.
          </Muted>
        </div>
      )}
    </Section>
  );
}

export function Keys() {
  const session = useInject(Session);
  const loaded = useAdmin<readonly Key[]>('/admin/keys');
  return (
    <>
      <PageHeader>API keys</PageHeader>
      <Show loaded={loaded}>
        {({ list, overview }) => (
          <>
            {overview.projects.length ? (
              <NewKey overview={overview} reload={loaded.reload} />
            ) : (
              <Nothing icon={<KeyRoundIcon />} title="No projects">
                Create a project first.
              </Nothing>
            )}
            <Section title="Keys in use">
              {list.length === 0 && <Muted>No keys.</Muted>}
              <List aria-label="Keys in use">
                {list.map(({ id, name, grants, createdBy, createdMs }) => (
                  <ListItem
                    key={id}
                    className="flex-row flex-wrap items-center justify-between gap-3 text-sm"
                  >
                    <div className="min-w-0">
                      <strong className="font-medium">{name}</strong>
                      <p>{grants.map(sayGrant).join('; ')}</p>
                      <Muted>
                        by {createdBy}, {time(createdMs)}
                      </Muted>
                    </div>
                    <Ask
                      label={`Revoke ${name}`}
                      title={`Revoke ${name}`}
                      reason={null}
                      tone="destructive"
                      act={async () => {
                        await session.send('DELETE', `/admin/keys/${encodeURIComponent(id)}`);
                        await loaded.reload();
                      }}
                    >
                      <p>
                        Applications with this key get no new configuration from now on. They keep
                        what they have, as long as it is valid.
                      </p>
                    </Ask>
                  </ListItem>
                ))}
              </List>
            </Section>
          </>
        )}
      </Show>
    </>
  );
}

const sayDetail = (detail: JournalEntry['detail']) =>
  Object.entries(detail)
    .filter(([, value]) => value !== '' && !(Array.isArray(value) && !value.length))
    .map(([name, value]) => `${name}: ${Array.isArray(value) ? value.join(', ') : String(value)}`)
    .join(' · ');

export function Journal() {
  const session = useInject(Session);
  const loaded = useLoad('journal', () => session.send<JournalEntry[]>('GET', '/admin/journal'));
  const [older, setOlder] = useState<readonly JournalEntry[]>([]);
  const [done, setDone] = useState(false);
  const { busy, error, run } = useAction();
  return (
    <>
      <PageHeader description="Accounts, roles, keys, projects and definitions. Changes of rules are in the audit log of each environment.">
        Journal of the server
      </PageHeader>
      <Show loaded={loaded}>
        {(first) => {
          const list = [...first, ...older];
          return (
            <>
              <Card>
                <CardContent>
                  <List ordered aria-label="Journal">
                    {list.map(({ id, actor, action, atMs, detail }) => (
                      <ListItem key={id} className="gap-0.5 text-sm">
                        <p>
                          <strong className="font-medium">{actor}</strong> {sayAction(action)}
                        </p>
                        <p>{sayDetail(detail)}</p>
                        <Muted>
                          <time dateTime={new Date(atMs).toISOString()}>{time(atMs)}</time>
                        </Muted>
                      </ListItem>
                    ))}
                  </List>
                </CardContent>
              </Card>
              <Problem error={error} />
              {first.length >= 100 && !done && (
                <Button
                  variant="outline"
                  className="self-start"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      const path = `/admin/journal?before=${list.at(-1)?.id}`;
                      const page = await session.send<JournalEntry[]>('GET', path);
                      setOlder([...older, ...page]);
                      setDone(page.length < 100);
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
    </>
  );
}
