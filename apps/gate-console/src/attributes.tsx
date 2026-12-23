// What an application tells about a user, and the rules that depend on it.
import { field, form, group } from '@joinbud/forms';
import type { FeatureManifest } from '@joinbud/gate';
import { useInject } from '@joinbud/react';
import { RouterLink } from '@joinbud/react/router';
import { Badge } from '@joinbud/ui/badge';
import { SelectField, TextField } from '@joinbud/ui/form-fields';
import { CopyField, List, ListItem, Muted, RowIcon, Section } from '@joinbud/ui/page';
import { TagIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { Session, useLoad } from './api.ts';
import { Ask, Create, Form, need, Problem, reading, Show, useForm } from './kit.tsx';
import { segmentPath } from './members.tsx';
import { InputError } from './policy.ts';
import { type Stored, useDefinitions, useProject } from './project.tsx';
import { projectHref, scopeHref } from './scope.tsx';
import { Targeting } from './targeting.tsx';
import { placeName } from './words.ts';

const text = () => field<string>();

const attributeTypes: Readonly<Record<string, string>> = {
  string: 'text',
  number: 'number',
  boolean: 'yes or no',
  'string[]': 'list of texts',
};
/** These need no definition. */
const always: Readonly<Record<string, string>> = {
  subjectId: 'The user, by an identifier that stays the same',
  anonymousId: 'A visitor who has not signed in',
  tenantId: 'The tenant the user belongs to',
  environment: 'The environment, such as production',
  channel: 'Where the application runs, for example web or ios',
  capabilities: 'What the application or the user is able to do',
};

/** Published rules by the attribute they use. */
type Uses = Readonly<
  Record<
    string,
    readonly {
      readonly feature?: string;
      /** In the place of a feature. */
      readonly segment?: string;
      /** Null where it is a condition of a lab. */
      readonly environment: string | null;
    }[]
  >
>;

function NewAttribute({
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
        if (Object.hasOwn(always, input.name))
          throw new InputError(['name'], 'This one always exists.');
        if (Object.hasOwn(definitions.attributes, input.name))
          throw new InputError(['name'], 'This attribute exists.');
        return input;
      }),
    }),
  );
  return (
    <Form
      model={model}
      submit="Add attribute"
      save={({ name, type }) =>
        save(
          {
            ...definitions,
            attributes: { ...definitions.attributes, [name]: type },
          } as FeatureManifest,
          digest,
        )
      }
    >
      <TextField
        node={model.fields.name}
        label="Name"
        hint="As your application passes it, for example plan."
      />
      <SelectField node={model.fields.type} label="Type" options={Object.entries(attributeTypes)} />
    </Form>
  );
}

function Attribute({
  project,
  name,
  about,
  uses,
  children,
}: {
  project: string;
  name: string;
  about: string | undefined;
  /** Undefined until they are known. */
  uses: Uses | undefined;
  children?: ReactNode;
}) {
  const places = uses && Object.hasOwn(uses, name) ? uses[name] : undefined;
  return (
    <ListItem className="flex-row flex-wrap items-center justify-between gap-3">
      <RowIcon>
        <TagIcon />
      </RowIcon>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="text-sm font-medium">{name}</span>
        <Muted>{about}</Muted>
        {places ? (
          <ul className="flex flex-wrap gap-1.5" aria-label={`Rules that use ${name}`}>
            {places.map(({ feature, segment = '', environment }) => {
              const path =
                feature === undefined
                  ? segmentPath(segment)
                  : `features/${encodeURIComponent(feature)}`;
              const name = feature ?? `segment ${segment}`;
              return (
                <li key={`${name} ${environment}`} className="max-w-full">
                  <Badge
                    variant="outline"
                    className="max-w-full"
                    render={
                      <RouterLink
                        href={
                          environment === null
                            ? projectHref(project, `/${path}`)
                            : scopeHref({ project, environment }, path)
                        }
                      />
                    }
                  >
                    <span className="truncate">
                      {name} {environment === null ? 'as a lab' : `in ${placeName(environment)}`}
                    </span>
                  </Badge>
                </li>
              );
            })}
          </ul>
        ) : (
          uses && <Muted>Not used by published rules</Muted>
        )}
      </div>
      {children}
    </ListItem>
  );
}

const examples: Readonly<Record<string, unknown>> = {
  string: 'example',
  number: 3,
  boolean: true,
  'string[]': ['example'],
};

export function Attributes() {
  const { name: project, project: known } = useProject();
  const session = useInject(Session);
  const { loaded, save } = useDefinitions(project);
  const path = `/admin/projects/${encodeURIComponent(project)}/attributes`;
  const { value: uses, error } = useLoad(path, () => session.send<Uses>('GET', path));
  const stored = loaded.value;
  return (
    <Targeting
      description="Facts about a user that your application passes along, so that rules can depend on them."
      actions={
        known?.defines &&
        stored && (
          <Create label="Add attribute" tone="default" compact>
            <NewAttribute stored={stored} save={save} />
          </Create>
        )
      }
    >
      <Problem error={error} />
      <Show loaded={loaded}>
        {({ definitions, digest }) => (
          <>
            <Section
              title="Of this project"
              hint="Under each one are the published rules that use it, as far as you may read them."
              flush
            >
              {Object.keys(definitions.attributes).length === 0 && (
                <Muted className="p-4">
                  None yet. Add one, such as plan or country, to give a feature to some users only.
                </Muted>
              )}
              <List className="empty:hidden" aria-label="Attributes">
                {Object.entries(definitions.attributes).map(([name, type]) => (
                  <Attribute
                    key={name}
                    {...{ project, name, uses }}
                    about={`Type: ${attributeTypes[type]}`}
                  >
                    {known?.defines && (
                      <Ask
                        label={`Remove ${name}`}
                        title={`Remove ${name}`}
                        reason={null}
                        tone="destructive"
                        act={() => {
                          const { [name]: _, ...rest } = definitions.attributes;
                          return save({ ...definitions, attributes: rest }, digest);
                        }}
                      >
                        <p>This is refused while a published condition uses it.</p>
                      </Ask>
                    )}
                  </Attribute>
                ))}
              </List>
            </Section>
            <Section
              title="Pass them in code"
              hint="Your application states them when it asks for features. The values here are examples. It decides with them itself, and does not send them to this server."
            >
              <CopyField
                label="Context"
                text={JSON.stringify({
                  subjectId: 'user-17',
                  attributes: Object.fromEntries(
                    Object.entries(definitions.attributes).map(([name, type]) => [
                      name,
                      examples[type],
                    ]),
                  ),
                })}
              />
            </Section>
            <Section
              title="Always available"
              hint="Rules can use these without a definition. Your application passes them beside the attributes."
              flush
            >
              <List aria-label="Always available">
                {Object.entries(always).map(([name, about]) => (
                  <Attribute key={name} {...{ project, name, about, uses }} />
                ))}
              </List>
            </Section>
          </>
        )}
      </Show>
    </Targeting>
  );
}
