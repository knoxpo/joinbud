// People, keys and the journal of the server.
import { field, form, group } from '@joinbud/forms';
import { useInject, useSignalValue } from '@joinbud/react';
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
import {
  Ask,
  Check,
  Copy,
  Form,
  need,
  Problem,
  reading,
  Section,
  Select,
  Show,
  Text,
  Title,
  useAction,
  useForm,
} from './kit.tsx';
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
    <div className="grid">
      <Select
        node={fields.project}
        label="Project"
        options={overview.projects.map(({ name }) => name)}
      />
      <Select
        node={fields.environment}
        label="Environment"
        options={[
          ...(isKey ? [] : [['', 'All environments'] as const]),
          ...environments.map(({ name }) => name),
        ]}
      />
      <Select
        node={fields.tenant}
        label="Tenant"
        options={[['', 'The project itself'], ['*', 'The project and all tenants'], ...tenants]}
      />
      <Select
        node={fields.role}
        label="Role"
        options={roles.map((role) => [role, roleNames[role] ?? role] as const)}
      />
    </div>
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
    <li>
      <h3>{name}</h3>
      <p className="facts">
        {admin && <span>administrator</span>}
        {disabled && <span className="attention">disabled</span>}
        {invited && <span>has not signed in yet</span>}
      </p>
      <ul className="grants" aria-label={`Roles of ${name}`}>
        {grants.map((grant) => (
          <li key={sayGrant(grant)}>
            {sayGrant(grant)}{' '}
            <button
              type="button"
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
            </button>
          </li>
        ))}
      </ul>
      {grants.length === 0 && <p className="quiet">No roles.</p>}
      <Problem error={error} />
      {link && (
        <Copy
          label={`Link for ${name}. It is shown only now, and works once`}
          text={location.origin + link}
        />
      )}
      <details>
        <summary>Manage {name}</summary>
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
        <div className="actions">
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              run(async () => {
                setLink((await session.send<{ link: string }>('POST', `${path}/link`)).link);
                await reload();
              })
            }
          >
            New password link
          </button>
          <button type="button" disabled={busy} onClick={() => change({ admin: !admin, disabled })}>
            {admin ? 'Remove as administrator' : 'Make administrator'}
          </button>
          <button
            type="button"
            className={disabled ? undefined : 'danger'}
            disabled={busy}
            onClick={() => change({ admin, disabled: !disabled })}
          >
            {disabled ? 'Enable' : 'Disable'}
          </button>
        </div>
      </details>
    </li>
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
      <Title>People</Title>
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
          <Text node={model.fields.name} label="Name" />
          <Check
            node={model.fields.admin}
            label="Administrator"
            hint="Manages people, keys and projects. Rules still need a role."
          />
        </Form>
        {link && (
          <Copy
            label={`Link for ${link.name}. It is shown only now, and works once`}
            text={location.origin + link.link}
          />
        )}
      </Section>
      <Section title="Accounts">
        <Show loaded={loaded}>
          {({ list, overview }) => (
            <ul className="log" aria-label="Accounts">
              {list.map((person) => (
                <PersonItem
                  key={person.name}
                  person={person}
                  overview={overview}
                  reload={loaded.reload}
                />
              ))}
            </ul>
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
        <div className="field">
          <label htmlFor="key-name">Name</label>
          <input id="key-name" value={name} onChange={(event) => setName(event.target.value)} />
          <p className="hint">Where it is used, for example web shop.</p>
        </div>
        <GrantInputs fields={model.fields} overview={overview} roles={overview.keyRoles} isKey />
      </Form>
      {created && (
        <div role="status">
          <Copy label="Key. It is shown only now" text={created.key} />
          <Copy label="Address of the configuration" text={created.url} />
          <p className="hint">
            Send the key with every request, in the header <code>Authorization: Bearer</code>.
          </p>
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
      <Title>API keys</Title>
      <Show loaded={loaded}>
        {({ list, overview }) => (
          <>
            {overview.projects.length ? (
              <NewKey overview={overview} reload={loaded.reload} />
            ) : (
              <p className="empty">Create a project first.</p>
            )}
            <Section title="Keys in use">
              {list.length === 0 && <p className="quiet">No keys.</p>}
              <ul className="rows" aria-label="Keys in use">
                {list.map(({ id, name, grants, createdBy, createdMs }) => (
                  <li key={id}>
                    <div>
                      <strong>{name}</strong>
                      <p>{grants.map(sayGrant).join('; ')}</p>
                      <p className="quiet">
                        by {createdBy}, {time(createdMs)}
                      </p>
                    </div>
                    <Ask
                      label={`Revoke ${name}`}
                      title={`Revoke ${name}`}
                      reason={null}
                      tone="danger"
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
                  </li>
                ))}
              </ul>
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
      <Title>Journal of the server</Title>
      <p className="hint">
        Accounts, roles, keys, projects and definitions. Changes of rules are in the audit log of
        each environment.
      </p>
      <Show loaded={loaded}>
        {(first) => {
          const list = [...first, ...older];
          return (
            <>
              <ol className="log" aria-label="Journal">
                {list.map(({ id, actor, action, atMs, detail }) => (
                  <li key={id}>
                    <p>
                      <strong>{actor}</strong> {sayAction(action)}
                    </p>
                    <p>{sayDetail(detail)}</p>
                    <p className="quiet">
                      <time dateTime={new Date(atMs).toISOString()}>{time(atMs)}</time>
                    </p>
                  </li>
                ))}
              </ol>
              <Problem error={error} />
              {first.length >= 100 && !done && (
                <button
                  type="button"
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
                </button>
              )}
            </>
          );
        }}
      </Show>
    </>
  );
}
