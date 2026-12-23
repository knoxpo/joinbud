// Projects: their environments and tenants, and the definitions of their features.
import { array, field, form, group } from '@joinbud/forms';
import type { FeatureDefinition, FeatureManifest } from '@joinbud/gate';
import { parseManifest } from '@joinbud/gate/schema';
import { useInject, useSignalValue } from '@joinbud/react';
import { RouterLink, useRoute } from '@joinbud/react/router';
import { useState } from 'react';
import { type Loaded, Projects, Session, useLoad } from './api.ts';
import { own, stages } from './feature.tsx';
import { kinds } from './features.tsx';
import {
  Area,
  Ask,
  Check,
  Copy,
  Difference,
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
import { navigate } from './navigate.ts';
import { InputError, readJson, readTime, readValue, timeText, valueText } from './policy.ts';
import { scopeHref } from './scope.tsx';

const text = () => field<string>();
const at = (project: string, path = '') => `/p/${encodeURIComponent(project)}${path && `/${path}`}`;

function useProjects() {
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
    <Section
      title="New project"
      hint="It starts with two environments: development, where authors publish alone, and production, where one other person approves."
    >
      <Form
        model={model}
        submit="Create project"
        save={async (value) => {
          await session.send('POST', '/admin/projects', value);
          await reload();
          await navigate(at(value.name));
        }}
      >
        <div className="pair">
          <Text node={model.fields.name} label="Name" hint="Used in addresses, for example shop." />
          <Text
            node={model.fields.id}
            label="Identifier of the definitions"
            hint="The same as id in defineFeatures. Without one, that is default."
          />
        </div>
      </Form>
    </Section>
  );
}

export function Home() {
  const loaded = useProjects();
  const admin = useSignalValue(useInject(Session).user)?.admin;
  return (
    <>
      <Title>Projects</Title>
      <Show loaded={loaded}>
        {({ projects }) => (
          <>
            {projects.length === 0 && (
              <p className="empty">
                {admin
                  ? 'Create the first project. An application usually has one.'
                  : 'You have no role in a project yet. Ask an administrator for one.'}
              </p>
            )}
            {projects.length > 0 && (
              <ul className="rows" aria-label="Projects">
                {projects.map(({ name, environments }) => (
                  <li key={name}>
                    <RouterLink href={at(name)}>{name}</RouterLink>
                    <ul className="inline" aria-label={`Environments of ${name}`}>
                      {environments.map((environment) => (
                        <li key={environment.name}>
                          <RouterLink
                            className="button"
                            href={scopeHref({ project: name, environment: environment.name })}
                          >
                            {environment.name}
                          </RouterLink>
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            )}
            {admin && <NewProject reload={loaded.reload} />}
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
    <details>
      <summary>Add an environment</summary>
      <Form
        model={model}
        submit="Add environment"
        save={async ({ name, approvals }) => {
          const path = `/admin/projects/${encodeURIComponent(project)}/environments/${encodeURIComponent(name)}`;
          await session.send('PUT', path, { approvals });
          await reload();
          model.reset();
        }}
      >
        <div className="pair">
          <Text node={model.fields.name} label="Name" />
          <Text node={model.fields.approvals} label="Approvals" inputMode="decimal" />
        </div>
      </Form>
    </details>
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
    <details>
      <summary>Add a tenant</summary>
      <Form
        model={model}
        submit="Add tenant"
        save={async (value) => {
          await session.send(
            'POST',
            `/admin/projects/${encodeURIComponent(project)}/tenants`,
            value,
          );
          await reload();
          model.reset();
        }}
      >
        <Text
          node={model.fields.name}
          label="Tenant"
          hint="The same text as tenantId in your application."
        />
      </Form>
    </details>
  );
}

export function ProjectPage() {
  const session = useInject(Session);
  const admin = useSignalValue(session.user)?.admin;
  const name = useRoute().match.params.project ?? '';
  const loaded = useProjects();
  const project = loaded.value?.projects.find((one) => one.name === name);
  return (
    <>
      <Title
        side={
          <RouterLink className="button" href={at(name, 'definitions')}>
            Definitions
          </RouterLink>
        }
      >
        {name}
      </Title>
      <Show loaded={loaded}>
        {() =>
          !project ? (
            <p>This project does not exist, or you have no role in it.</p>
          ) : (
            <>
              <Section title="Environments">
                <ul className="rows" aria-label="Environments">
                  {project.environments.map(({ name: environment, approvals }) => (
                    <li key={environment}>
                      <RouterLink href={scopeHref({ project: name, environment })}>
                        {environment}
                      </RouterLink>
                      <p>
                        {approvals === 0
                          ? 'Authors publish alone'
                          : `${approvals} ${approvals === 1 ? 'approval' : 'approvals'} before publishing`}
                      </p>
                      {admin && (
                        <Ask
                          label={`Change ${environment}`}
                          title={`Approvals in ${environment}`}
                          reason={null}
                          tone="primary"
                          extra={
                            <div className="field">
                              <label htmlFor="approvals">Approvals before publishing</label>
                              <input
                                id="approvals"
                                name="approvals"
                                type="number"
                                min={0}
                                max={20}
                                required
                                defaultValue={approvals}
                              />
                            </div>
                          }
                          act={async (_, data) => {
                            const count = readApprovals(String(data.get('approvals')), []);
                            const path = `/admin/projects/${encodeURIComponent(name)}/environments/${encodeURIComponent(environment)}`;
                            await session.send('PUT', path, { approvals: count });
                            await loaded.reload();
                          }}
                        >
                          <p>With 0, everybody who may publish can do so without a review.</p>
                        </Ask>
                      )}
                    </li>
                  ))}
                </ul>
                {admin && <NewEnvironment project={name} reload={loaded.reload} />}
              </Section>
              <Section
                title="Tenants"
                hint="A tenant can have its own rules for features that allow it."
              >
                {project.tenants.length === 0 && <p className="quiet">No tenants.</p>}
                <ul>
                  {project.tenants.map((tenant) => (
                    <li key={tenant}>{tenant}</li>
                  ))}
                </ul>
                {admin && <NewTenant project={name} reload={loaded.reload} />}
              </Section>
            </>
          )
        }
      </Show>
    </>
  );
}

interface Stored {
  readonly definitions: FeatureManifest;
  readonly digest: string;
}
function useDefinitions(project: string) {
  const session = useInject(Session);
  const path = `/admin/projects/${encodeURIComponent(project)}/definitions`;
  const loaded = useLoad(path, () => session.send<Stored>('GET', path));
  const save = async (definitions: FeatureManifest, digest: string) => {
    await session.send('PUT', path, { definitions, digest });
    await loaded.reload();
  };
  return { loaded, save };
}

const Warning = () => (
  <p className="hint">
    An application refuses rules for features that its own build does not know, and keeps its last
    configuration. Release the application with a new feature before you publish rules for it.
  </p>
);

const lines = (value: object) => JSON.stringify(value, null, 1).split('\n');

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
  const names = next
    ? [...new Set([...Object.keys(definitions.features), ...Object.keys(next.features)])].sort()
    : [];
  const changed = names.filter(
    (name) =>
      JSON.stringify(own(definitions.features, name)) !==
      JSON.stringify(next && own(next.features, name)),
  );
  return (
    <Section
      title="Import from code"
      hint="Replaces all definitions with the ones of your application. Write them to a file with JSON.stringify(features.manifest)."
    >
      <Form model={model} submit="Compare" save={async (value) => setNext(value)}>
        <div className="field">
          <label htmlFor="file">File</label>
          <input
            id="file"
            type="file"
            accept=".json,application/json"
            onChange={async (event) => {
              const file = event.target.files?.[0];
              if (file) model.fields.json.setValue(await file.text(), { source: 'user' });
            }}
          />
        </div>
        <Area node={model.fields.json} label="Definitions as JSON" rows={6} />
      </Form>
      {next && (
        <div role="status">
          {changed.length === 0 && <p>The features are the same.</p>}
          <ul className="changes">
            {changed.map((name) => {
              const [old, now] = [own(definitions.features, name), own(next.features, name)];
              return (
                <li key={name}>
                  <h3>
                    {name} {!old ? 'is new' : !now ? 'is removed' : 'changes'}
                  </h3>
                  {old && now && <Difference before={lines(old)} after={lines(now)} />}
                </li>
              );
            })}
          </ul>
          <Warning />
          <Problem error={error} />
          <div className="actions">
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await save(next, digest);
                  setNext(undefined);
                  model.reset();
                })
              }
            >
              Replace the definitions
            </button>
            <button type="button" onClick={() => setNext(undefined)}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </Section>
  );
}

function Attributes({
  stored: { definitions, digest },
  save,
}: {
  stored: Stored;
  save: (definitions: FeatureManifest, digest: string) => Promise<void>;
}) {
  const model = useForm(() =>
    form({
      structure: group({ name: text(), type: text() }),
      initialValue: () => ({ name: '', type: 'string' }),
      mode: 'submit',
      schema: reading((input: { name: string; type: string }) => {
        need(input, 'name');
        if (Object.hasOwn(definitions.attributes, input.name))
          throw new InputError(['name'], 'This attribute exists.');
        return input;
      }),
    }),
  );
  const change = (attributes: object) =>
    save({ ...definitions, attributes } as FeatureManifest, digest);
  return (
    <Section
      title="Attributes"
      hint="What your application tells about a user, so that conditions can use it. User, visitor, tenant, environment, channel and capabilities always exist."
    >
      <ul className="rows" aria-label="Attributes">
        {Object.entries(definitions.attributes).map(([name, type]) => (
          <li key={name}>
            <span>{name}</span>
            <span className="quiet">{attributeTypes[type]}</span>
            <Ask
              label={`Remove ${name}`}
              title={`Remove ${name}`}
              reason={null}
              tone="danger"
              act={() => {
                const { [name]: _, ...rest } = definitions.attributes;
                return change(rest);
              }}
            >
              <p>This is refused while a published condition uses it.</p>
            </Ask>
          </li>
        ))}
      </ul>
      <details>
        <summary>Add an attribute</summary>
        <Form
          model={model}
          submit="Add attribute"
          save={async ({ name, type }) => {
            await change({ ...definitions.attributes, [name]: type });
            model.reset();
          }}
        >
          <div className="pair">
            <Text node={model.fields.name} label="Name" />
            <Select
              node={model.fields.type}
              label="Type"
              options={Object.entries(attributeTypes)}
            />
          </div>
        </Form>
      </details>
    </Section>
  );
}
const attributeTypes: Readonly<Record<string, string>> = {
  string: 'text',
  number: 'number',
  boolean: 'yes or no',
  'string[]': 'list of texts',
};

export function Definitions() {
  const name = useRoute().match.params.project ?? '';
  const defines = useProjects().value?.projects.find((one) => one.name === name)?.defines;
  const { loaded, save } = useDefinitions(name);
  return (
    <>
      <Title
        side={
          defines && (
            <RouterLink className="button primary" href={at(name, 'new-feature')}>
              New feature
            </RouterLink>
          )
        }
      >
        Definitions of {name}
      </Title>
      <Show loaded={loaded}>
        {(stored) => (
          <>
            <p>
              Identifier: <code>{stored.definitions.id}</code>
            </p>
            <Section title="Features">
              {Object.keys(stored.definitions.features).length === 0 && (
                <p className="quiet">No features.</p>
              )}
              <ul className="rows" aria-label="Definitions">
                {Object.entries(stored.definitions.features).map(([key, { kind, description }]) => (
                  <li key={key}>
                    <div>
                      <RouterLink href={at(name, `definitions/${encodeURIComponent(key)}`)}>
                        {key}
                      </RouterLink>
                      <p>{description}</p>
                    </div>
                    <span className="quiet">{kinds[kind]}</span>
                  </li>
                ))}
              </ul>
            </Section>
            {defines && (
              <>
                <Attributes key={stored.digest} stored={stored} save={save} />
                <Import key={`import ${stored.digest}`} stored={stored} save={save} />
              </>
            )}
            <Section
              title="Use in code"
              hint="The definitions as JSON, for example to load them where the application is built."
            >
              <Copy label="Definitions" text={JSON.stringify(stored.definitions)} />
            </Section>
          </>
        )}
      </Show>
    </>
  );
}

interface DefinitionForm {
  key: string;
  kind: string;
  description: string;
  owner: string;
  lifecycle: string;
  visibility: string;
  variants: string;
  schema: string;
  default: string;
  safeDefault: string;
  tenant: string;
  user: boolean;
  server: boolean;
  requires: { feature: string; equals: string }[];
  review: string;
}
const definitionStructure = group({
  key: text(),
  kind: text(),
  description: text(),
  owner: text(),
  lifecycle: text(),
  visibility: text(),
  variants: text(),
  schema: text(),
  default: text(),
  safeDefault: text(),
  tenant: text(),
  user: field<boolean>(),
  server: field<boolean>(),
  requires: array(group({ feature: text(), equals: text() })),
  review: text(),
});

const emptyDefinition: FeatureDefinition = {
  kind: 'boolean',
  default: false,
  safeDefault: false,
  visibility: 'client-resolved',
};

function definitionForm(key: string, definition: FeatureDefinition): DefinitionForm {
  return {
    key,
    kind: definition.kind,
    description: definition.description ?? '',
    owner: definition.owner ?? '',
    lifecycle: definition.lifecycle ?? '',
    visibility: definition.visibility ?? 'server-only',
    variants: definition.kind === 'variant' ? definition.variants.join(', ') : 'control, treatment',
    schema:
      definition.kind === 'json'
        ? JSON.stringify(definition.schema, null, 2)
        : '{ "type": "object", "properties": {} }',
    default: valueText(definition, definition.default),
    safeDefault: valueText(definition, definition.safeDefault),
    tenant: definition.authority?.tenant ?? '',
    user: definition.authority?.user !== undefined,
    server: definition.authority?.server !== undefined,
    requires: (definition.requires ?? []).map(({ feature, equals }) => ({
      feature,
      equals: String(equals),
    })),
    review: timeText(definition.reviewAtMs),
  };
}

const starts: Readonly<Record<string, string>> = {
  boolean: 'false',
  number: '0',
  json: '{}',
  string: '',
  variant: 'control',
};

function readDefinition(
  input: DefinitionForm,
  old: FeatureDefinition,
  features: FeatureManifest['features'],
): FeatureDefinition {
  const variants = input.variants.split(',').flatMap((part) => part.trim() || []);
  const shape = {
    kind: input.kind,
    ...(input.kind === 'variant' ? { variants } : {}),
    ...(input.kind === 'json' ? { schema: readJson(input.schema, ['schema']) } : {}),
  } as FeatureDefinition;
  const value = (name: 'default' | 'safeDefault') => {
    if (input.kind === 'variant' && !variants.includes(input[name]))
      throw new InputError([name], 'Enter one of the variants.');
    return readValue(shape, input[name], [name]);
  };
  const authority = {
    ...(input.tenant ? { tenant: input.tenant } : {}),
    ...(input.user ? { user: 'eligible-preference' } : {}),
    ...(input.server ? { server: 'enforce' } : {}),
  };
  const reviewAtMs = readTime(input.review, ['review']);
  const requires = input.requires.map(({ feature, equals }, i) => {
    const needed = own(features, feature);
    if (!needed) throw new InputError(['requires', i, 'feature'], 'Choose a feature.');
    return { feature, equals: readValue(needed, equals, ['requires', i, 'equals']) };
  });
  // Fields that the form does not show stay as they are.
  const {
    description: _d,
    owner: _o,
    lifecycle: _l,
    visibility: _v,
    authority: _a,
    requires: _r,
    reviewAtMs: _t,
    ...rest
  } = old;
  return {
    ...rest,
    ...shape,
    default: value('default'),
    safeDefault: input.kind === 'boolean' ? false : value('safeDefault'),
    ...(input.description.trim() ? { description: input.description.trim() } : {}),
    ...(input.owner.trim() ? { owner: input.owner.trim() } : {}),
    ...(input.lifecycle ? { lifecycle: input.lifecycle } : {}),
    ...(input.visibility === 'server-only' && !old.visibility
      ? {}
      : { visibility: input.visibility }),
    ...(Object.keys(authority).length ? { authority } : {}),
    ...(requires.length ? { requires } : {}),
    ...(reviewAtMs === undefined ? {} : { reviewAtMs }),
  } as FeatureDefinition;
}

function DefinitionEditor({
  project,
  feature,
  stored: { definitions, digest },
  save,
}: {
  project: string;
  feature?: string | undefined;
  stored: Stored;
  save: (definitions: FeatureManifest, digest: string) => Promise<void>;
}) {
  const { features } = definitions;
  const old = feature === undefined ? undefined : own(features, feature);
  const model = useForm(() =>
    form({
      structure: definitionStructure,
      initialValue: () => definitionForm(feature ?? '', old ?? emptyDefinition),
      mode: 'submit',
      schema: reading((input: DefinitionForm) => {
        const key = input.key.trim();
        if (!/^[a-z][a-zA-Z0-9_]*(\.[a-z][a-zA-Z0-9_]*)*$/.test(key))
          throw new InputError(
            ['key'],
            'Start with a small letter. Use letters, digits, _ and dots.',
          );
        if (feature === undefined && Object.hasOwn(features, key))
          throw new InputError(['key'], 'This feature exists.');
        return { key, definition: readDefinition(input, old ?? emptyDefinition, features) };
      }),
    }),
  );
  const { fields } = model;
  const kind = useSignalValue(fields.kind.value);
  const requires = useSignalValue(fields.requires.controls);
  const others = Object.keys(features).filter((key) => key !== feature);
  const value = (name: 'default' | 'safeDefault', label: string, hint: string) =>
    kind === 'boolean' ? (
      <Select
        node={fields[name]}
        label={label}
        hint={hint}
        options={[
          ['false', 'Off'],
          ['true', 'On'],
        ]}
      />
    ) : kind === 'json' ? (
      <Area node={fields[name]} label={label} hint={hint} />
    ) : (
      <Text node={fields[name]} label={label} hint={hint} />
    );
  return (
    <Form
      model={model}
      submit={feature === undefined ? 'Create feature' : 'Save definition'}
      save={async ({ key, definition }) => {
        await save({ ...definitions, features: { ...features, [key]: definition } }, digest);
        await navigate(at(project, 'definitions'));
      }}
    >
      {feature === undefined && (
        <>
          <Text
            node={fields.key}
            label="Key"
            hint="The name in your code, for example checkout.express."
          />
          <div className="field">
            <label htmlFor="kind">Kind</label>
            <select
              id="kind"
              value={kind}
              onChange={(event) => {
                const next = event.target.value;
                fields.kind.setValue(next, { source: 'user' });
                fields.default.setValue(starts[next] ?? '', { source: 'user' });
                fields.safeDefault.setValue(starts[next] ?? '', { source: 'user' });
              }}
            >
              <option value="boolean">On or off</option>
              <option value="variant">Named variants</option>
              <option value="string">Text</option>
              <option value="number">Number</option>
              <option value="json">Structured value</option>
            </select>
          </div>
        </>
      )}
      <Text node={fields.description} label="Description" />
      {kind === 'variant' && <Text node={fields.variants} label="Variants, separated by commas" />}
      {kind === 'json' && <Area node={fields.schema} label="Schema" rows={6} />}
      <div className="pair">
        {value('default', 'Default', 'What people get when no rule applies.')}
        {kind !== 'boolean' &&
          value('safeDefault', 'Safe value', 'What people get when the feature is unavailable.')}
      </div>
      <Select
        node={fields.visibility}
        label="Who may see it"
        options={[
          ['client-resolved', 'Servers, and applications that run at users'],
          ['server-resolved', 'Servers, which may pass the result on'],
          ['server-only', 'Servers only'],
        ]}
      />
      <div className="pair">
        <Text node={fields.owner} label="Owner" />
        <Select node={fields.lifecycle} label="Stage" options={[['', 'Not stated'], ...stages]} />
        <Text node={fields.review} label="Review on" type="datetime-local" />
      </div>
      <fieldset>
        <legend>Who else may decide</legend>
        <Select
          node={fields.tenant}
          label="Tenants"
          options={[
            ['', 'may not change it'],
            ['restrict', 'may deny it to their users'],
            ['assign', 'may deny it or choose a value'],
          ]}
        />
        <Check node={fields.user} label="Users may choose it for themselves" />
        <Check
          node={fields.server}
          label="Rules may force a value on everyone, whatever tenants choose"
        />
      </fieldset>
      <fieldset>
        <legend>Needs other features</legend>
        {requires.map((item, i) => (
          <div className="pair" key={item.id}>
            <Select
              node={item.fields.feature}
              label={`Feature ${i + 1}`}
              options={[['', 'Choose'], ...others]}
            />
            <Text
              node={item.fields.equals}
              label={`Value ${i + 1}`}
              hint="true or false for on or off"
            />
            <button
              type="button"
              onClick={() => fields.requires.remove(item.id, { source: 'user' })}
            >
              Remove feature {i + 1}
            </button>
          </div>
        ))}
        <button
          type="button"
          disabled={!others.length}
          onClick={() => fields.requires.add({ feature: '', equals: 'true' }, { source: 'user' })}
        >
          Add feature
        </button>
      </fieldset>
      <Warning />
    </Form>
  );
}

export function DefinitionPage() {
  const { project = '', feature } = useRoute().match.params;
  const { loaded, save } = useDefinitions(project);
  return (
    <>
      <Title>{feature ?? 'New feature'}</Title>
      <Show loaded={loaded}>
        {(stored) =>
          feature !== undefined && !own(stored.definitions.features, feature) ? (
            <p>This feature has no definition.</p>
          ) : (
            <>
              <DefinitionEditor
                key={stored.digest}
                project={project}
                feature={feature}
                stored={stored}
                save={save}
              />
              {feature !== undefined && (
                <Section title="Remove">
                  <Ask
                    label="Remove definition"
                    title={`Remove ${feature}`}
                    reason={null}
                    tone="danger"
                    act={async () => {
                      const { [feature]: _, ...features } = stored.definitions.features;
                      await save({ ...stored.definitions, features }, stored.digest);
                      await navigate(at(project, 'definitions'));
                    }}
                  >
                    <p>
                      This is refused while published rules or kill switches use it. Remove the code
                      that asks for the feature first.
                    </p>
                  </Ask>
                </Section>
              )}
            </>
          )
        }
      </Show>
    </>
  );
}
