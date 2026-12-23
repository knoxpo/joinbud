// People, keys and the journal of the server.
import { field, form, group } from '@joinbud/forms';
import { useInject, useSignalValue } from '@joinbud/react';
import { Badge } from '@joinbud/ui/badge';
import { Button } from '@joinbud/ui/button';
import { Card, CardContent } from '@joinbud/ui/card';
import { Filters, type FilterValues } from '@joinbud/ui/filters';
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
  RowIcon,
  Section,
} from '@joinbud/ui/page';
import { Timeline } from '@joinbud/ui/timeline';
import {
  ActivityIcon,
  CalendarIcon,
  KeyRoundIcon,
  RocketIcon,
  SettingsIcon,
  ShieldIcon,
  ToggleLeftIcon,
  UserIcon,
  WebhookIcon,
} from 'lucide-react';
import { type ReactNode, useState } from 'react';
import {
  type Grant,
  type JournalEntry,
  type Key,
  type Overview,
  type Person,
  Session,
  useLoad,
} from './api.ts';
import { PersonPeek } from './cards.tsx';
import { filterQuery, useFilters } from './filter.ts';
import {
  Ask,
  Create,
  Form,
  Nothing,
  need,
  Problem,
  reading,
  Show,
  useAction,
  useForm,
  useOlder,
} from './kit.tsx';
import { InputError, time } from './policy.ts';
import { placeName, roleNames, SHARED, sayAction, serverActions } from './words.ts';

const text = () => field<string>();
const placeOf = ({ environment, tenant }: Grant) =>
  `${environment ? placeName(environment) : 'all environments'}${
    tenant === '*' ? ' and all tenants' : tenant && `, tenant ${tenant}`
  }`;
const roleOf = ({ role }: Grant) => roleNames[role]?.split(':')[0] ?? role;
/** A role, where the project is known. */
export const sayRole = (grant: Grant) => `${roleOf(grant)} in ${placeOf(grant)}`;
const sayGrant = (grant: Grant) => `${roleOf(grant)} in ${grant.project}, ${placeOf(grant)}`;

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
  const {
    environments = [],
    tenants = [],
    sharedSegments,
  } = overview.projects.find(({ name }) => name === project) ?? {};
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
          ...(sharedSegments ? [[SHARED, 'Shared segments'] as const] : []),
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
        <RowIcon>
          <UserIcon />
        </RowIcon>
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

interface Invitation {
  readonly name: string;
  readonly link: string;
}

function NewPerson({
  created,
  reload,
}: {
  created: (link: Invitation) => void;
  reload: () => Promise<void>;
}) {
  const session = useInject(Session);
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
    <Form
      model={model}
      submit="Add"
      save={async (value) => {
        const answer = await session.send<{ link: string }>('POST', '/admin/users', value);
        created({ name: value.name, link: answer.link });
        await reload();
      }}
    >
      <TextField node={model.fields.name} label="Name" />
      <CheckField
        node={model.fields.admin}
        label="Administrator"
        hint="Manages people, keys and projects. Rules still need a role."
      />
    </Form>
  );
}

export function People() {
  const loaded = useAdmin<readonly Person[]>('/admin/users');
  const [link, setLink] = useState<Invitation>();
  return (
    <>
      <PageHeader
        actions={
          <Create
            label="Add somebody"
            tone="default"
            hint="They choose their password with a link that you send them."
          >
            <NewPerson created={setLink} reload={loaded.reload} />
          </Create>
        }
      >
        People
      </PageHeader>
      {link && (
        <Card role="status">
          <CardContent>
            <CopyField
              label={`Link for ${link.name}. It is shown only now, and works once`}
              text={location.origin + link.link}
            />
          </CardContent>
        </Card>
      )}
      <Section title="Accounts" flush>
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

interface Created {
  readonly key: string;
  readonly url: string;
}

function NewKey({
  overview,
  created,
  reload,
}: {
  overview: Overview;
  created: (key: Created) => void;
  reload: () => Promise<void>;
}) {
  const session = useInject(Session);
  const [name, setName] = useState('');
  const model = useForm(() => grantModel(overview, overview.keyRoles, true));
  return (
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
        const document =
          {
            'app-client': 'client-config',
            'segment-sync': 'segments/NAME/members',
            monitor: 'health',
          }[grant.role] ?? 'config';
        const url = `${location.origin}/api/projects/${encodeURIComponent(grant.project)}/environments/${encodeURIComponent(grant.environment)}${tenant}/${document}`;
        created({ key, url });
        await reload();
      }}
    >
      <LabelledField id="key-name" label="Name" hint="Where it is used, for example web shop.">
        <Input id="key-name" value={name} onChange={(event) => setName(event.target.value)} />
      </LabelledField>
      <GrantInputs fields={model.fields} overview={overview} roles={overview.keyRoles} isKey />
    </Form>
  );
}

export function Keys() {
  const session = useInject(Session);
  const loaded = useAdmin<readonly Key[]>('/admin/keys');
  const [created, setCreated] = useState<Created>();
  return (
    <>
      <PageHeader
        description="An application reads its configuration with a key, and another tool keeps members of lists up to date with one. A key for clients is not a secret, because everybody who has the application can read it."
        actions={
          loaded.value?.overview.projects.length ? (
            <Create
              label="New key"
              tone="default"
              hint="Lets an application read its configuration."
            >
              <NewKey
                overview={loaded.value.overview}
                created={setCreated}
                reload={loaded.reload}
              />
            </Create>
          ) : undefined
        }
      >
        API keys
      </PageHeader>
      {created && (
        <Card role="status">
          <CardContent className="flex flex-col gap-4">
            <CopyField label="Key. It is shown only now" text={created.key} />
            <CopyField
              label={
                created.url.endsWith('/members')
                  ? 'Address of a list, with its name in the place of NAME'
                  : created.url.endsWith('/health')
                    ? 'Address for alerts'
                    : 'Address of the configuration'
              }
              text={created.url}
            />
            <Muted>
              Send the key with every request, in the header <code>Authorization: Bearer</code>.
            </Muted>
          </CardContent>
        </Card>
      )}
      <Show loaded={loaded}>
        {({ list, overview }) =>
          list.length === 0 ? (
            <Nothing icon={<KeyRoundIcon />} title="No keys">
              {overview.projects.length
                ? 'Create one for each application.'
                : 'Create a project first.'}
            </Nothing>
          ) : (
            <Section title="Keys in use" flush>
              <List aria-label="Keys in use">
                {list.map(({ id, name, grants, createdBy, createdMs }) => (
                  <ListItem
                    key={id}
                    className="flex-row flex-wrap items-center justify-between gap-3 text-sm"
                  >
                    <RowIcon>
                      <KeyRoundIcon />
                    </RowIcon>
                    <div className="min-w-0 flex-1">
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
          )
        }
      </Show>
    </>
  );
}

const sayDetail = (detail: JournalEntry['detail']) =>
  Object.entries(detail)
    .filter(([, value]) => value !== '' && !(Array.isArray(value) && !value.length))
    .map(([name, value]) => `${name}: ${Array.isArray(value) ? value.join(', ') : String(value)}`)
    .join(' · ');

const journalIcons: Readonly<Record<string, ReactNode>> = {
  user: <UserIcon />,
  role: <ShieldIcon />,
  key: <KeyRoundIcon />,
  webhook: <WebhookIcon />,
  definitions: <ToggleLeftIcon />,
  pipeline: <RocketIcon />,
};
const gone = ['user.change', 'role.revoke', 'key.revoke', 'webhook.remove', 'pipeline.remove'];

function JournalEntries({ values }: { values: FilterValues }) {
  const session = useInject(Session);
  const read = (more: [string, string][] = []) =>
    session.send<JournalEntry[]>(
      'GET',
      `/admin/journal?${new URLSearchParams([...filterQuery(values), ...more])}`,
    );
  const loaded = useLoad('journal', () => read());
  const { older, button } = useOlder<JournalEntry>(({ id }) => read([['before', String(id)]]));
  return (
    <Show loaded={loaded}>
      {(first) => (
        <>
          {first.length === 0 && <Muted>No entry matches.</Muted>}
          <Timeline
            label="Journal"
            entries={[...first, ...older].map(({ id, actor, action, atMs, detail }) => {
              const { project } = detail;
              return {
                key: id,
                atMs,
                icon: journalIcons[action.split('.')[0] ?? ''] ?? <SettingsIcon />,
                tone: gone.includes(action) ? ('danger' as const) : undefined,
                children: (
                  <>
                    <p>
                      {typeof project === 'string' ? (
                        <PersonPeek project={project} id={actor} />
                      ) : (
                        <strong className="font-medium">{actor}</strong>
                      )}{' '}
                      {sayAction(action)}
                    </p>
                    <p className="text-muted-foreground empty:hidden">{sayDetail(detail)}</p>
                  </>
                ),
              };
            })}
          />
          {button(older.at(-1) ?? first.at(-1), first.length)}
        </>
      )}
    </Show>
  );
}

export function Journal() {
  const session = useInject(Session);
  const people = useLoad('people', () => session.send<Person[]>('GET', '/admin/users'));
  const [values, setValues] = useFilters(['actor', 'action', 'time']);
  return (
    <>
      <PageHeader description="Accounts, roles, keys and projects, with their features and attributes. Changes of rules are in the audit log of each environment.">
        Journal of the server
      </PageHeader>
      <Filters
        fields={[
          {
            key: 'actor',
            label: 'Person',
            icon: <UserIcon />,
            options: (people.value ?? []).map(({ name }) => name),
          },
          { key: 'action', label: 'Action', icon: <ActivityIcon />, options: serverActions },
          { key: 'time', label: 'Time', icon: <CalendarIcon /> },
        ]}
        values={values}
        onChange={setValues}
      />
      <JournalEntries key={JSON.stringify(values)} values={values} />
    </>
  );
}
