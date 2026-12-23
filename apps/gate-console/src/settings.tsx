// Settings of a project: its owner, who may see it, reviews, and its definitions as a file.
import { field, form, group } from '@joinbud/forms';
import type { FeatureManifest } from '@joinbud/gate';
import { parseManifest } from '@joinbud/gate/schema';
import { useInject } from '@joinbud/react';
import { RouterLink } from '@joinbud/react/router';
import { Button, buttonVariants } from '@joinbud/ui/button';
import { AreaField, Choice, LabelledField, SelectField, TextField } from '@joinbud/ui/form-fields';
import { Input } from '@joinbud/ui/input';
import {
  Actions,
  CopyField,
  Facts,
  FieldGrid,
  List,
  ListItem,
  Muted,
  PageHeader,
  RowIcon,
  Section,
} from '@joinbud/ui/page';
import { DownloadIcon, LayersIcon, UserIcon } from 'lucide-react';
import { useState } from 'react';
import { type Person, type Project, Session, useLoad } from './api.ts';
import { Difference, download, Form, Problem, reading, Show, useAction, useForm } from './kit.tsx';
import { sayRole } from './people.tsx';
import { InputError, own } from './policy.ts';
import {
  Approvals,
  noProject,
  type Stored,
  sayApprovals,
  useDefinitions,
  useProject,
  Warning,
} from './project.tsx';
import { placeName } from './words.ts';

const text = () => field<string>();
const access = {
  closed: 'People with a role in it',
  open: 'Everybody who can sign in, to read',
} as const;

/** For administrators, who also see the names of all people. */
function General({
  project: { name, owner, open, staleDays },
  people,
  reload,
}: {
  project: Project;
  people: readonly Person[];
  reload: () => Promise<void>;
}) {
  const session = useInject(Session);
  const [saved, setSaved] = useState(false);
  const model = useForm(() =>
    form({
      structure: group({ owner: text(), access: text(), days: text() }),
      initialValue: () => ({
        owner: owner ?? '',
        access: open ? 'open' : 'closed',
        days: String(staleDays),
      }),
      mode: 'submit',
      schema: reading((input: { owner: string; access: string; days: string }) => {
        const days = Number(input.days);
        if (!Number.isInteger(days) || days < 1 || days > 3_650)
          throw new InputError(['days'], 'Enter a whole number from 1 to 3650.');
        return { ...input, days };
      }),
    }),
  );
  const names = new Set([
    ...people.filter(({ disabled }) => !disabled).map((person) => person.name),
    ...(owner ? [owner] : []),
  ]);
  return (
    <Form
      model={model}
      submit="Save settings"
      save={async (next) => {
        setSaved(false);
        await session.send('PUT', `/admin/projects/${encodeURIComponent(name)}`, {
          owner: next.owner || null,
          open: next.access === 'open',
          staleDays: next.days,
        });
        await reload();
        setSaved(true);
      }}
    >
      <FieldGrid>
        <SelectField
          node={model.fields.owner}
          label="Owner"
          hint="Whom to ask about this project. This gives no rights."
          options={[['', 'Nobody'], ...names]}
        />
        <SelectField
          node={model.fields.access}
          label="Who can see it"
          hint="Only signed-in people, never the public. Tenants always need a role."
          options={Object.entries(access)}
        />
        <TextField
          node={model.fields.days}
          label="Days until a feature is stale"
          hint="Counted from its last change. The page Lifecycle uses it."
          inputMode="decimal"
        />
      </FieldGrid>
      <p role="status" className="text-sm text-muted-foreground empty:hidden">
        {saved && 'Saved.'}
      </p>
    </Form>
  );
}

function AdminSettings({ project, reload }: { project: Project; reload: () => Promise<void> }) {
  const session = useInject(Session);
  const loaded = useLoad('/admin/users', () =>
    session.send<readonly Person[]>('GET', '/admin/users'),
  );
  return (
    <Show loaded={loaded}>
      {(people) => {
        const members = people.flatMap(({ name, disabled, grants }) => {
          const roles = grants.filter((grant) => grant.project === project.name);
          return roles.length && !disabled ? [{ name, roles }] : [];
        });
        return (
          <>
            <Section title="Owner and access">
              <General project={project} people={people} reload={reload} />
            </Section>
            <Section
              title="People with a role"
              hint="Administrators of the server manage every project, and need a role to change rules."
              flush
              actions={
                <RouterLink href="/people" className={buttonVariants({ variant: 'outline' })}>
                  Manage people
                </RouterLink>
              }
            >
              {members.length === 0 && <Muted className="p-4">Nobody has a role.</Muted>}
              <List className="empty:hidden" aria-label="People with a role">
                {members.map(({ name, roles }) => (
                  <ListItem key={name} className="flex-row items-center gap-3">
                    <RowIcon>
                      <UserIcon />
                    </RowIcon>
                    <div className="min-w-0 flex-1">
                      <span className="text-sm font-medium">{name}</span>
                      <Muted>{roles.map(sayRole).join('; ')}</Muted>
                    </div>
                  </ListItem>
                ))}
              </List>
            </Section>
          </>
        );
      }}
    </Show>
  );
}

const lines = (value: unknown) => JSON.stringify(value, null, 1).split('\n');

function Import({
  stored: { definitions, digest },
  save,
}: {
  stored: Stored;
  save: (definitions: FeatureManifest, digest: string) => Promise<void>;
}) {
  const [next, setNext] = useState<FeatureManifest>();
  const { error, run, busy } = useAction();
  const model = useForm(() =>
    form({
      structure: group({ json: text() }),
      initialValue: () => ({ json: '' }),
      mode: 'submit',
      schema: reading(({ json }: { json: string }) => {
        const parsed = parseManifest(json);
        if (parsed.ok) return parsed.value;
        const [{ path, code }] = parsed.issues;
        throw new InputError(
          ['json'],
          `These are not valid definitions: ${path || 'document'}, ${code}.`,
        );
      }),
    }),
  );
  const changed = next
    ? (['features', 'attributes'] as const).flatMap((part) => {
        const [before, after]: Readonly<Record<string, unknown>>[] = [
          definitions[part],
          next[part],
        ];
        return [...new Set([...Object.keys(before), ...Object.keys(after)])]
          .sort()
          .map((name) => ({ part, name, old: own(before, name), now: own(after, name) }))
          .filter(({ old, now }) => JSON.stringify(old) !== JSON.stringify(now));
      })
    : [];
  return (
    <Section
      title="Import and compare"
      hint="Compares features and attributes with a file, such as the one joinbud gate generate prints. Nothing changes before you replace them."
    >
      <Form model={model} submit="Compare" save={async (value) => setNext(value)}>
        <LabelledField id="file" label="File">
          <Input
            id="file"
            type="file"
            accept=".json,application/json"
            onChange={async (event) => {
              const file = event.target.files?.[0];
              if (file) model.fields.json.setValue(await file.text(), { source: 'user' });
            }}
          />
        </LabelledField>
        <AreaField node={model.fields.json} label="Definitions as JSON" rows={6} />
      </Form>
      {next && (
        <div role="status" className="flex flex-col gap-4">
          {next.id !== definitions.id && (
            <p>
              The identifier changes from {definitions.id} to {next.id}.
            </p>
          )}
          {changed.length === 0 && <p>The features and attributes are the same.</p>}
          <List className="empty:hidden">
            {changed.map(({ part, name, old, now }) => (
              <ListItem key={`${part} ${name}`}>
                <h3 className="text-sm font-medium">
                  {part === 'attributes' && 'Attribute '}
                  {name} {!old ? 'is new' : !now ? 'is removed' : 'changes'}
                </h3>
                {old !== undefined && now !== undefined && (
                  <Difference before={lines(old)} after={lines(now)} />
                )}
              </ListItem>
            ))}
          </List>
          <Warning />
          <Problem error={error} />
          <Actions>
            <Button
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await save(next, digest);
                  setNext(undefined);
                  model.reset();
                })
              }
            >
              Replace features and attributes
            </Button>
            <Button variant="outline" onClick={() => setNext(undefined)}>
              Cancel
            </Button>
          </Actions>
        </div>
      )}
    </Section>
  );
}

function Export({ project, definitions }: { project: string; definitions: FeatureManifest }) {
  return (
    <Section
      title="Export"
      hint="Features and attributes as JSON, for example to load them where the application is built. Rules are not part of it."
      actions={
        <Button
          variant="outline"
          onClick={() =>
            download(
              `${project}.json`,
              `${JSON.stringify(definitions, null, 2)}\n`,
              'application/json',
            )
          }
        >
          <DownloadIcon />
          Download
        </Button>
      }
    >
      <CopyField label="Definitions" text={JSON.stringify(definitions)} />
    </Section>
  );
}

const modes = {
  own: 'In each environment, which has segments of its own',
  shared: 'In the project, so all environments share them',
} as const;

/** Where segments belong. The server refuses a change once there is one. */
function SegmentMode({
  project: { name, sharedSegments },
  admin,
  reload,
}: {
  project: Project;
  admin: boolean | undefined;
  reload: () => Promise<void>;
}) {
  const session = useInject(Session);
  const { busy, error, run } = useAction();
  const mode = sharedSegments ? 'shared' : 'own';
  return (
    <Section
      title="Segments"
      hint="Choose before you create the first segment. After that it cannot change."
    >
      {admin ? (
        <Choice
          label="Where segments belong"
          value={mode}
          disabled={busy}
          onChange={(next) =>
            next !== mode &&
            void run(async () => {
              const path = `/admin/projects/${encodeURIComponent(name)}/segments`;
              await session.send('PUT', path, { shared: next === 'shared' });
              await reload();
            })
          }
          options={Object.entries(modes)}
        />
      ) : (
        <p>{modes[mode]}</p>
      )}
      <Problem error={error} />
    </Section>
  );
}

export function ProjectSettings() {
  const { name, loaded, admin, project } = useProject();
  const { loaded: definitions, save } = useDefinitions(name);
  return (
    <>
      <PageHeader>Settings</PageHeader>
      <Show loaded={loaded}>
        {() =>
          !project ? (
            noProject
          ) : (
            <>
              <Section title="Project">
                <Facts
                  facts={[
                    ['Name', name],
                    ...(definitions.value
                      ? [['Identifier in code', definitions.value.definitions.id] as const]
                      : []),
                    ['Stale after', `${project.staleDays} days without a change`],
                    ...(admin
                      ? []
                      : ([
                          ['Owner', project.owner ?? 'Nobody'],
                          ['Who can see it', access[project.open ? 'open' : 'closed']],
                        ] as const)),
                  ]}
                />
              </Section>
              {admin && <AdminSettings key={name} project={project} reload={loaded.reload} />}
              <Section
                title="Reviews"
                hint="How many other people approve before something is published."
                flush
              >
                <List aria-label="Reviews">
                  {[
                    ...project.environments,
                    ...(project.sharedSegments ? [project.sharedSegments] : []),
                  ].map((place) => (
                    <ListItem key={place.name} className="flex-row flex-wrap items-center gap-3">
                      <RowIcon>
                        <LayersIcon />
                      </RowIcon>
                      <div className="min-w-0 flex-1">
                        <span className="text-sm font-medium first-letter:uppercase">
                          {placeName(place.name)}
                        </span>
                        <Muted>{sayApprovals(place)}</Muted>
                      </div>
                      {admin && <Approvals {...{ project: name, place, reload: loaded.reload }} />}
                    </ListItem>
                  ))}
                </List>
              </Section>
              <SegmentMode
                key={`segments ${name}`}
                {...{ project, admin, reload: loaded.reload }}
              />
              <Show loaded={definitions}>
                {(stored) => (
                  <>
                    {project.defines && (
                      <Import key={`import ${stored.digest}`} stored={stored} save={save} />
                    )}
                    <Export project={name} definitions={stored.definitions} />
                  </>
                )}
              </Show>
            </>
          )
        }
      </Show>
    </>
  );
}
