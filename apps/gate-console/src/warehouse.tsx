// The data warehouse of an environment, which gets a copy of what people saw and did.
import { field, form, group } from '@joinbud/forms';
import { useInject, useSignalValue } from '@joinbud/react';
import { Badge } from '@joinbud/ui/badge';
import { Button } from '@joinbud/ui/button';
import { AreaField, CheckField, SelectField, TextField } from '@joinbud/ui/form-fields';
import { Actions, CodeBlock, Disclosure, Facts, Muted, Section } from '@joinbud/ui/page';
import { useEffect } from 'react';
import { Session, useLoad } from './api.ts';
import { Ask, Create, Form, need, Problem, reading, Show, useAction, useForm } from './kit.tsx';
import { InputError, time } from './policy.ts';

const kinds = {
  clickhouse: 'ClickHouse',
  bigquery: 'BigQuery',
  snowflake: 'Snowflake',
  https: 'Any HTTPS address',
} as const;
type Kind = keyof typeof kinds;
type Name =
  | 'url'
  | 'project'
  | 'dataset'
  | 'account'
  | 'user'
  | 'role'
  | 'warehouse'
  | 'database'
  | 'schema'
  | 'table';
/** What each kind asks for, in order. */
const asks: Readonly<
  Record<Kind, readonly (readonly [name: Name, label: string, hint?: string])[]>
> = {
  clickhouse: [
    ['url', 'Address', 'Of the HTTP interface, such as https://clickhouse.example.com:8443.'],
    ['database', 'Database'],
    ['table', 'Table'],
    ['user', 'User', 'It only needs the right to insert into this table.'],
  ],
  bigquery: [
    ['project', 'Google Cloud project'],
    ['dataset', 'Dataset'],
    ['table', 'Table'],
  ],
  snowflake: [
    ['account', 'Account identifier', 'Such as myorg-myaccount.'],
    ['user', 'User'],
    ['role', 'Role', 'It only needs the right to insert into this table.'],
    ['warehouse', 'Warehouse'],
    ['database', 'Database'],
    ['schema', 'Schema'],
    ['table', 'Table'],
  ],
  https: [['url', 'Address', 'It gets a POST request with one JSON object on each line.']],
};
const names = [...new Set(Object.values(asks).flatMap((list) => list.map(([name]) => name)))];
const secrets: Readonly<Record<Kind, string>> = {
  clickhouse: 'Password',
  bigquery: 'Key of the service account (JSON)',
  snowflake: 'Private key (PEM, without a passphrase)',
  https: 'Header Authorization (optional)',
};
const ids = [
  ['hashed', 'As a SHA-256 hash'],
  ['plain', 'As they are'],
] as const;

interface Warehouse {
  readonly kind: Kind;
  readonly settings: Readonly<Partial<Record<Name, string | null>>>;
  readonly ids: string;
  /** Of an own receiver, whose address can be a secret. */
  readonly host?: string;
  readonly active: boolean;
  /** The statement that creates the table. */
  readonly table: string;
  readonly sent: number;
  readonly lost: number;
  readonly waiting: number;
  readonly lastMs: number | null;
  readonly tries: number;
  readonly nextMs: number;
  readonly error: string | null;
}

type Input = Record<Name, string> & {
  kind: string;
  ids: string;
  secret: string;
  active: boolean;
};

function WarehouseForm({
  old,
  path,
  saved,
}: {
  old?: Warehouse;
  path: string;
  saved: () => Promise<void>;
}) {
  const session = useInject(Session);
  const model = useForm(() => {
    const text = () => field<string>();
    const settings = Object.fromEntries(
      names.map((name) => [name, old?.settings[name] ?? (name === 'table' ? 'gate_events' : '')]),
    ) as Record<Name, string>;
    return form({
      structure: group({
        kind: text(),
        ids: text(),
        secret: text(),
        active: field<boolean>(),
        ...(Object.fromEntries(names.map((name) => [name, text()])) as Record<
          Name,
          ReturnType<typeof text>
        >),
      }),
      initialValue: (): Input => ({
        kind: old?.kind ?? 'clickhouse',
        ids: old?.ids ?? 'hashed',
        secret: '',
        active: old?.active ?? true,
        ...settings,
      }),
      mode: 'submit',
      schema: reading((input: Input) => {
        const kind = input.kind as Kind;
        const kept = old?.kind === kind;
        const wanted = asks[kind].map(([name]) => name);
        if (!(kept && kind === 'https')) need(input, ...wanted);
        if (!kept && kind !== 'https') need(input, 'secret');
        const url = input.url.trim();
        if (wanted.includes('url') && url && !/^https?:\/\/[^/@]+/.test(url))
          throw new InputError(['url'], 'Enter an address that starts with https://.');
        const settings = wanted.flatMap((name) => {
          const value = input[name].trim();
          return value ? [[name, value] as const] : [];
        });
        return {
          kind,
          ids: input.ids,
          active: input.active,
          settings: Object.fromEntries(settings),
          ...(input.secret.trim() ? { secret: input.secret.trim() } : {}),
        };
      }),
    });
  });
  const { fields } = model;
  const kind = useSignalValue(fields.kind.value) as Kind;
  const kept = old?.kind === kind;
  const Secret = kind === 'bigquery' || kind === 'snowflake' ? AreaField : TextField;
  return (
    <Form
      model={model}
      submit="Save warehouse"
      save={async (body) => {
        await session.send('PUT', path, body);
        await saved();
      }}
    >
      <SelectField node={fields.kind} label="Kind" options={Object.entries(kinds)} />
      {asks[kind].map(([name, label, hint]) => (
        <TextField
          key={name}
          node={fields[name]}
          label={label}
          hint={
            kept && kind === 'https'
              ? `It goes to ${old?.host} now. Leave this empty to keep the address.`
              : hint
          }
        />
      ))}
      <Secret
        key={`${kind} secret`}
        node={fields.secret}
        label={secrets[kind]}
        {...(Secret === TextField ? { type: 'password' as const, autoComplete: 'off' } : {})}
        hint={
          kept
            ? 'Leave this empty to keep the one that is saved.'
            : 'The server keeps it and never shows it again.'
        }
      />
      <SelectField
        node={fields.ids}
        label="Ids of people"
        hint="You can join a hash with your own tables by hashing your ids the same way. Whoever knows an id can still find its hash. Names of tenants are not hashed."
        options={ids}
      />
      <CheckField node={fields.active} label="Active" />
    </Form>
  );
}

function stateOf({ active, error, lastMs }: Warehouse) {
  if (!active) return <Badge variant="secondary">Off</Badge>;
  if (error !== null) return <Badge variant="destructive">Fails</Badge>;
  return lastMs === null ? (
    <Badge variant="warning">Nothing sent yet</Badge>
  ) : (
    <Badge variant="info">Connected</Badge>
  );
}

function State({
  value,
  path,
  reload,
}: {
  value: Warehouse;
  path: string;
  reload: () => Promise<void>;
}) {
  const session = useInject(Session);
  const { busy, error, run } = useAction();
  const { kind, settings } = value;
  const waits = value.active && value.waiting > 0;
  // The server sends within some seconds, and this page says how it went.
  // biome-ignore lint/correctness/useExhaustiveDependencies: starts again with each new state
  useEffect(() => {
    if (!waits) return;
    const timer = setTimeout(() => void reload(), 3_000);
    return () => clearTimeout(timer);
  }, [value]);
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
          {kinds[kind]} {stateOf(value)}
        </p>
        <Actions>
          <Button
            variant="outline"
            disabled={busy || !value.active}
            onClick={() =>
              run(async () => {
                await session.send('POST', `${path}/test`);
                await reload();
              })
            }
          >
            Send a test
          </Button>
          <Create label="Edit the warehouse" title="Warehouse" plain="Edit">
            <WarehouseForm old={value} path={path} saved={reload} />
          </Create>
          <Ask
            label="Disconnect"
            title="Disconnect the warehouse"
            reason={null}
            tone="destructive"
            act={async () => {
              await session.send('DELETE', path);
              await reload();
            }}
          >
            <p>
              The table stays as it is.{' '}
              {value.waiting > 0 && `${value.waiting.toLocaleString()} rows that wait are lost.`}
            </p>
          </Ask>
        </Actions>
      </div>
      <Problem error={error} />
      {value.error !== null && (
        <p role="alert" className="text-sm text-destructive [overflow-wrap:anywhere]">
          {value.error}
          {value.active && `. Nothing is lost yet. The server tries again ${time(value.nextMs)}.`}
        </p>
      )}
      <Facts
        facts={[
          ...(value.host ? ([['Address', value.host]] as const) : []),
          ...asks[kind].flatMap(([name, label]) =>
            name !== 'url' && settings[name] ? ([[label, settings[name]]] as const) : [],
          ),
          ['Rows sent', value.sent.toLocaleString()],
          ['Waiting', value.waiting.toLocaleString()],
          ...(value.lost ? ([['Lost', value.lost.toLocaleString()]] as const) : []),
          ...(value.lastMs === null ? [] : ([['Last sent', time(value.lastMs)]] as const)),
        ]}
      />
      {value.table && (
        <Disclosure title="Create the table" defaultOpen={value.lastMs === null}>
          <div className="flex flex-col gap-3">
            <Muted>
              Run this once in {kinds[kind]}. The server does not create or change the table.
            </Muted>
            <CodeBlock text={value.table} />
          </div>
        </Disclosure>
      )}
    </div>
  );
}

export function WarehouseSection({
  project,
  environment,
}: {
  project: string;
  environment: string;
}) {
  const session = useInject(Session);
  const path = `/admin/projects/${encodeURIComponent(project)}/environments/${encodeURIComponent(environment)}/warehouse`;
  const loaded = useLoad(path, () => session.send<{ warehouse: Warehouse | null }>('GET', path));
  return (
    <Section
      title="Warehouse"
      hint="A copy of who saw which variant, and of the events you send, in a table of your own."
      actions={
        loaded.value?.warehouse === null && (
          <Create label="Connect a warehouse" title="Warehouse" tone="default">
            <WarehouseForm path={path} saved={loaded.reload} />
          </Create>
        )
      }
    >
      <Show loaded={loaded}>
        {({ warehouse }) =>
          warehouse ? (
            <State value={warehouse} path={path} reload={loaded.reload} />
          ) : (
            <Muted>
              No warehouse yet. The results of experiments do not need one: the server calculates
              them.
            </Muted>
          )
        }
      </Show>
    </Section>
  );
}
