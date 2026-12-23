// Projects: their environments and tenants, and the definitions of their features.

import { field, form, group } from '@joinbud/forms';
import type { FeatureManifest } from '@joinbud/gate';
import { useInject, useSignalValue } from '@joinbud/react';
import { RouterLink, useRoute } from '@joinbud/react/router';
import { Badge } from '@joinbud/ui/badge';
import { buttonVariants } from '@joinbud/ui/button';
import { Card, CardContent } from '@joinbud/ui/card';
import { Filters } from '@joinbud/ui/filters';
import { Choice, LabelledField, SearchInput, TextField } from '@joinbud/ui/form-fields';
import { Input } from '@joinbud/ui/input';
import { List, ListItem, Muted, PageHeader, RowIcon } from '@joinbud/ui/page';
import { Building2Icon, FolderIcon, LayersIcon, ToggleLeftIcon } from 'lucide-react';
import { useState } from 'react';
import { type Environment, type Loaded, Projects, Session, useLoad } from './api.ts';
import { FeaturePeek } from './cards.tsx';
import { NewFeature } from './definition.tsx';
import { featureFields, fitsFeature, KindIcon, kinds } from './features.tsx';
import { useFilters } from './filter.ts';
import { Ask, Create, Form, Nothing, nameLink, need, reading, Show, useForm } from './kit.tsx';
import { navigate } from './navigate.ts';
import { InputError } from './policy.ts';
import { projectHref, scopeHref } from './scope.tsx';
import { placeName, SHARED } from './words.ts';

const text = () => field<string>();
/** An entry with its actions on the other side. */
const row = 'flex-row flex-wrap items-center justify-between gap-3';
const at = (project: string, path = '') => `/p/${encodeURIComponent(project)}${path && `/${path}`}`;

export function useProjects() {
  const projects = useInject(Projects);
  const value = useSignalValue(projects.value);
  const failed = useSignalValue(projects.status) === 'error';
  const error = useSignalValue(projects.error);
  const loaded: Loaded<NonNullable<typeof value>> = {
    value,
    error: failed ? error : undefined,
    reload: async () => void (await projects.refresh()),
  };
  return loaded;
}

function NewProject({ reload }: { reload: () => Promise<void> }) {
  const session = useInject(Session);
  const model = useForm(() =>
    form({
      structure: group({ name: text(), id: text() }),
      initialValue: () => ({ name: '', id: 'default' }),
      mode: 'submit',
      schema: reading((input: { name: string; id: string }) => {
        need(input, 'name', 'id');
        return input;
      }),
    }),
  );
  return (
    <Form
      model={model}
      submit="Create project"
      save={async (value) => {
        await session.send('POST', '/admin/projects', value);
        await reload();
        await navigate(at(value.name));
      }}
    >
      <TextField
        node={model.fields.name}
        label="Name"
        hint="Used in addresses, for example shop."
      />
      <TextField
        node={model.fields.id}
        label="Identifier of the definitions"
        hint="The same as id in defineFeatures. Without one, that is default."
      />
    </Form>
  );
}

export function Home() {
  const loaded = useProjects();
  const admin = useSignalValue(useInject(Session).user)?.admin;
  const [text, setText] = useState('');
  const add = admin && (
    <Create
      label="New project"
      tone="default"
      compact
      hint="It starts with two environments: development, where authors publish alone, and production, where one other person approves."
    >
      <NewProject reload={loaded.reload} />
    </Create>
  );
  return (
    <>
      <PageHeader actions={add}>Projects</PageHeader>
      <Show loaded={loaded}>
        {({ projects }) => (
          <>
            {projects.length === 0 && (
              <Nothing icon={<FolderIcon />} title="No projects">
                {admin
                  ? 'Create the first project. An application usually has one.'
                  : 'You have no role in a project yet. Ask an administrator for one.'}
              </Nothing>
            )}
            {projects.length > 0 && (
              <SearchInput
                label="Search projects"
                className="-mb-4"
                value={text}
                onChange={setText}
              />
            )}
            {projects.length > 0 && (
              <ul
                className="grid grid-cols-[repeat(auto-fill,minmax(min(18rem,100%),1fr))] gap-4"
                aria-label="Projects"
              >
                {projects
                  .filter(({ name }) => name.toLowerCase().includes(text.trim().toLowerCase()))
                  .map(({ name, environments, tenants }) => (
                    <li key={name}>
                      <Card className="h-full">
                        <CardContent className="flex flex-col gap-4">
                          <div className="flex items-center gap-3">
                            <RowIcon>
                              <FolderIcon />
                            </RowIcon>
                            <div className="min-w-0">
                              <RouterLink className={nameLink} href={at(name)}>
                                {name}
                              </RouterLink>
                              <Muted>
                                {tenants.length === 1 ? '1 tenant' : `${tenants.length} tenants`}
                              </Muted>
                            </div>
                          </div>
                          <ul
                            className="flex flex-wrap gap-2"
                            aria-label={`Environments of ${name}`}
                          >
                            {environments.map((environment) => (
                              <li key={environment.name}>
                                <RouterLink
                                  className={buttonVariants({ variant: 'outline', size: 'sm' })}
                                  href={scopeHref({ project: name, environment: environment.name })}
                                >
                                  {environment.name}
                                </RouterLink>
                              </li>
                            ))}
                          </ul>
                        </CardContent>
                      </Card>
                    </li>
                  ))}
              </ul>
            )}
          </>
        )}
      </Show>
    </>
  );
}

function NewEnvironment({ project, reload }: { project: string; reload: () => Promise<void> }) {
  const session = useInject(Session);
  const model = useForm(() =>
    form({
      structure: group({ name: text(), approvals: text() }),
      initialValue: () => ({ name: '', approvals: '1' }),
      mode: 'submit',
      schema: reading((input: { name: string; approvals: string }) => {
        need(input, 'name');
        return { name: input.name, approvals: readApprovals(input.approvals, ['approvals']) };
      }),
    }),
  );
  return (
    <Form
      model={model}
      submit="Add environment"
      save={async ({ name, approvals }) => {
        const path = `/admin/projects/${encodeURIComponent(project)}/environments/${encodeURIComponent(name)}`;
        await session.send('PUT', path, { approvals });
        await reload();
      }}
    >
      <TextField node={model.fields.name} label="Name" />
      <TextField
        node={model.fields.approvals}
        label="Approvals before publishing"
        inputMode="decimal"
      />
    </Form>
  );
}

function readApprovals(input: string, path: string[]): number {
  const count = Number(input);
  if (input.trim() && Number.isInteger(count) && count >= 0 && count <= 20) return count;
  throw new InputError(path, 'Enter a number from 0 to 20.');
}

function NewTenant({ project, reload }: { project: string; reload: () => Promise<void> }) {
  const session = useInject(Session);
  const model = useForm(() =>
    form({
      structure: group({ name: text() }),
      initialValue: () => ({ name: '' }),
      mode: 'submit',
      schema: reading((input: { name: string }) => {
        need(input, 'name');
        return input;
      }),
    }),
  );
  return (
    <Form
      model={model}
      submit="Add tenant"
      save={async (value) => {
        await session.send('POST', `/admin/projects/${encodeURIComponent(project)}/tenants`, value);
        await reload();
      }}
    >
      <TextField
        node={model.fields.name}
        label="Tenant"
        hint="The same text as tenantId in your application."
      />
    </Form>
  );
}

/** The project of the address, for the pages that list its parts. */
export function useProject() {
  const name = useRoute().match.params.project ?? '';
  const loaded = useProjects();
  const admin = useSignalValue(useInject(Session).user)?.admin;
  return { name, loaded, admin, project: loaded.value?.projects.find((one) => one.name === name) };
}
export const noProject = <p>This project does not exist, or you have no role in it.</p>;

/** Changes how many people have to approve what is published in an environment. */
export function Approvals({
  project,
  place: { name: environment, approvals, reviewedMembers },
  reload,
}: {
  project: string;
  place: Environment;
  reload: () => Promise<void>;
}) {
  const session = useInject(Session);
  return (
    <Ask
      label={`Change ${placeName(environment)}`}
      title={`Reviews ${environment === SHARED ? 'of shared segments' : `in ${environment}`}`}
      reason={null}
      tone="outline"
      extra={
        <>
          <LabelledField id="approvals" label="Approvals before publishing">
            <Input
              id="approvals"
              name="approvals"
              type="number"
              min={0}
              max={20}
              required
              defaultValue={approvals}
            />
          </LabelledField>
          <Choice
            label="Members of lists"
            name="members"
            defaultValue={reviewedMembers ? 'reviewed' : 'direct'}
            options={[
              ['direct', 'Change at once, also from other tools'],
              ['reviewed', 'Change only with a change request'],
            ]}
          />
        </>
      }
      act={async (_, data) => {
        const count = readApprovals(String(data.get('approvals')), []);
        const path = `/admin/projects/${encodeURIComponent(project)}/environments/${encodeURIComponent(environment)}`;
        await session.send('PUT', path, {
          approvals: count,
          reviewedMembers: data.get('members') === 'reviewed',
        });
        await reload();
      }}
    >
      <p>
        With 0, everybody who may publish can do so without a review.
        {environment === SHARED &&
          ' Shared segments reach every environment, so the strictest environment counts if it asks for more.'}
      </p>
    </Ask>
  );
}
export const sayApprovals = ({ approvals, reviewedMembers }: Environment) =>
  `${
    approvals === 0
      ? 'Authors publish alone'
      : `${approvals} ${approvals === 1 ? 'approval' : 'approvals'} before publishing`
  }${reviewedMembers ? ', also for members of lists' : ''}`;

export function Environments() {
  const { name, loaded, admin, project } = useProject();
  return (
    <>
      <PageHeader
        description="Each environment has its own rules, reviews and history."
        actions={
          admin &&
          project && (
            <Create label="Add environment" tone="default" compact>
              <NewEnvironment project={name} reload={loaded.reload} />
            </Create>
          )
        }
      >
        Environments
      </PageHeader>
      <Show loaded={loaded}>
        {() =>
          !project ? (
            noProject
          ) : (
            <Card className="py-0" data-flush>
              <List aria-label="Environments">
                {project.environments.map((place) => (
                  <ListItem key={place.name} className={row}>
                    <RowIcon>
                      <LayersIcon />
                    </RowIcon>
                    <div className="min-w-0 flex-1">
                      <RouterLink
                        className={nameLink}
                        href={scopeHref({ project: name, environment: place.name })}
                      >
                        {place.name}
                      </RouterLink>
                      <Muted>{sayApprovals(place)}</Muted>
                    </div>
                    {admin && <Approvals {...{ project: name, place, reload: loaded.reload }} />}
                  </ListItem>
                ))}
              </List>
            </Card>
          )
        }
      </Show>
    </>
  );
}

export function Tenants() {
  const { name, loaded, admin, project } = useProject();
  return (
    <>
      <PageHeader
        description="A tenant can have its own rules for features that allow it."
        actions={
          admin &&
          project && (
            <Create label="Add tenant" tone="default" compact>
              <NewTenant project={name} reload={loaded.reload} />
            </Create>
          )
        }
      >
        Tenants
      </PageHeader>
      <Show loaded={loaded}>
        {() =>
          !project ? (
            noProject
          ) : project.tenants.length === 0 ? (
            <Nothing icon={<Building2Icon />} title="No tenants">
              Add the customers or organizations that your application separates, if it has any.
            </Nothing>
          ) : (
            <Card className="py-0" data-flush>
              <List aria-label="Tenants">
                {project.tenants.map((tenant) => (
                  <ListItem key={tenant} className={row}>
                    <RowIcon>
                      <Building2Icon />
                    </RowIcon>
                    <RouterLink
                      className={`${nameLink} min-w-0 flex-1`}
                      href={projectHref(name, `/tenants/${encodeURIComponent(tenant)}`)}
                    >
                      {tenant}
                    </RouterLink>
                  </ListItem>
                ))}
              </List>
            </Card>
          )
        }
      </Show>
    </>
  );
}

export interface Stored {
  readonly definitions: FeatureManifest;
  readonly digest: string;
}
export function useDefinitions(project: string) {
  const session = useInject(Session);
  const path = `/admin/projects/${encodeURIComponent(project)}/definitions`;
  const loaded = useLoad(path, () => session.send<Stored>('GET', path));
  const save = async (definitions: FeatureManifest, digest: string) => {
    await session.send('PUT', path, { definitions, digest });
    await loaded.reload();
  };
  return { loaded, save };
}

export const Warning = () => (
  <Muted>
    An application refuses rules for features that its own build does not know, and keeps its last
    configuration. Release the application with a new feature before you publish rules for it.
  </Muted>
);

/** What the code can ask for, whoever gets it. */
export function ProjectFeatures() {
  const { name, project } = useProject();
  const { loaded } = useDefinitions(name);
  const [text, setText] = useState('');
  const [chosen, setChosen] = useFilters(['kind', 'stage', 'owner']);
  return (
    <>
      <PageHeader
        description="Everything your code can ask for. Each environment decides who gets it."
        actions={project?.defines && <NewFeature project={name} done={loaded.reload} />}
      >
        Features
      </PageHeader>
      <Show loaded={loaded}>
        {({ definitions: { features } }) => {
          if (Object.keys(features).length === 0)
            return (
              <Nothing icon={<ToggleLeftIcon />} title="No features">
                <p>Create the first one here, or import the ones of your code in the settings.</p>
              </Nothing>
            );
          const shown = Object.entries(features).filter(
            ([key, one]) =>
              `${key} ${one.description ?? ''} ${one.owner ?? ''}`
                .toLowerCase()
                .includes(text.trim().toLowerCase()) && fitsFeature(chosen, one),
          );
          return (
            <>
              <Filters
                fields={featureFields(Object.values(features))}
                values={chosen}
                onChange={setChosen}
              >
                <SearchInput
                  label="Find a feature"
                  className="min-w-48 flex-1"
                  value={text}
                  onChange={setText}
                />
              </Filters>
              {shown.length === 0 && <Muted>No feature matches.</Muted>}
              <Card className={shown.length ? 'py-0' : 'hidden'} data-flush>
                <List aria-label="Features">
                  {shown.map(([key, { kind, description }]) => (
                    <ListItem key={key} className={row}>
                      <KindIcon kind={kind} />
                      <div className="min-w-0 flex-1">
                        <FeaturePeek project={name} feature={key} />
                        <Muted>{description}</Muted>
                      </div>
                      <Badge variant="secondary">{kinds[kind]}</Badge>
                    </ListItem>
                  ))}
                </List>
              </Card>
            </>
          );
        }}
      </Show>
    </>
  );
}
