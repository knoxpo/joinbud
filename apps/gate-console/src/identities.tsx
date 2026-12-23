// One person: what they get, why, and a value of their own. Also the people applications have seen.
import type { FeatureDefinition, FeatureScope } from '@joinbud/gate';
import { useInject, useSignalValue } from '@joinbud/react';
import { RouterLink } from '@joinbud/react/router';
import { Badge } from '@joinbud/ui/badge';
import { Button } from '@joinbud/ui/button';
import { Choice, LabelledField, SearchInput } from '@joinbud/ui/form-fields';
import { Input } from '@joinbud/ui/input';
import { Actions, List, ListItem, Muted, PageHeader, Section } from '@joinbud/ui/page';
import { Tags } from '@joinbud/ui/suggest';
import { type SubmitEvent, useRef, useState } from 'react';
import { controlPath, type Environment, Projects, Session, useLoad } from './api.ts';
import { Ask, Problem, Show, useAction, useOlder, Warn } from './kit.tsx';
import { segmentPath } from './members.tsx';
import { navigate } from './navigate.ts';
import { PersonFields, readPerson, sayPerson } from './person.tsx';
import {
  InputError,
  type Json,
  type Override,
  overridesIn,
  own,
  readJson,
  say,
  time,
  withOverride,
} from './policy.ts';
import { useScope } from './scope.tsx';
import { Decisions } from './test.tsx';
import { loadSetup, type Person, type Setup, scopeFor, segmentsFor, withDraft } from './trial.ts';
import { sayReason } from './words.ts';

type Attribute = Override['if']['attribute'];
interface Shown {
  readonly person: Person;
  readonly setup: Setup;
  readonly now: FeatureScope;
  readonly segments: readonly string[];
}
/** Somebody that an application has seen. */
interface Seen {
  readonly id: string;
  readonly tenantId?: string;
  readonly firstMs: number;
  readonly seenMs: number;
  readonly attributes: NonNullable<Person['context']['attributes']>;
}

/** By what a rule can name somebody. */
const nameOfPerson = ({ context }: Person): readonly [Attribute, string] | undefined =>
  context.subjectId !== undefined
    ? ['subjectId', context.subjectId]
    : context.anonymousId !== undefined
      ? ['anonymousId', context.anonymousId]
      : undefined;

/** Proposes a value for one person, or takes it back without one. */
function useOverride() {
  const { content, client, newest, href } = useScope();
  return async (
    feature: string,
    [attribute, id]: readonly [Attribute, string],
    value: Json | undefined,
    prove?: (policies: typeof content) => void,
  ) => {
    const policy = withOverride(own(content, feature), attribute, id, value);
    const { [feature]: _, ...rest } = content;
    const next = Object.keys(policy).length ? { ...rest, [feature]: policy } : rest;
    prove?.(next);
    const draft = await client.createDraft(next, newest?.contentRevision ?? 0, {
      title: value === undefined ? `Remove an override of ${feature}` : `Override ${feature}`,
    });
    await navigate(href(`change-requests/${encodeURIComponent(draft.id)}`));
  };
}

function OverrideButton({
  feature,
  definition,
  shown: { person, setup, now },
}: {
  feature: string;
  definition: FeatureDefinition;
  shown: Shown;
}) {
  const { content } = useScope();
  const save = useOverride();
  const name = nameOfPerson(person);
  if (!name) return null;
  const [attribute, id] = name;
  const existing = overridesIn(own(content, feature)).find(
    ({ if: condition }) => condition.attribute === attribute && condition.value.includes(id),
  );
  const current = existing ? existing.value : now.lookup(feature).value;
  const values =
    definition.kind === 'boolean'
      ? [true, false]
      : definition.kind === 'variant'
        ? definition.variants
        : undefined;
  return (
    <Ask
      label={existing ? 'Change override' : 'Override'}
      title={`${feature} for ${id}`}
      reason={null}
      tone="outline"
      extra={
        values ? (
          <Choice
            label="Value"
            name="value"
            defaultValue={JSON.stringify(current)}
            options={[
              ...values.map((value) => [JSON.stringify(value), say(value)] as const),
              ...(existing ? [['', 'As the rules decide, without an override'] as const] : []),
            ]}
          />
        ) : (
          <LabelledField
            id="override"
            label="Value as JSON"
            {...(existing ? { hint: 'Leave it empty to remove the override.' } : {})}
          >
            <Input
              id="override"
              name="value"
              required={!existing}
              defaultValue={JSON.stringify(current)}
            />
          </LabelledField>
        )
      }
      act={(_, data) => {
        const text = String(data.get('value') ?? '').trim();
        const value = text ? (readJson(text, ['value']) as Json) : undefined;
        return save(feature, name, value, (policies) => {
          if (value === undefined) return;
          const { value: actual, reason } = scopeFor(withDraft(setup, policies), person).lookup(
            feature,
          );
          if (JSON.stringify(actual) !== JSON.stringify(value))
            throw new InputError(
              [],
              `That would have no effect. They would still get ${say(actual)} (${sayReason(reason)}), which comes before an override.`,
            );
        });
      }}
    >
      <p>This becomes a change request with a rule at the top of the feature.</p>
      {definition.visibility === 'client-resolved' && (
        <Warn>
          Applications decide this feature by themselves, so everybody can read its rules. This id
          becomes public.
        </Warn>
      )}
    </Ask>
  );
}

function Result({ shown }: { shown: Shown }) {
  const { project, environment, manifest, can, href } = useScope();
  const { person, now, segments } = shown;
  return (
    <>
      <Section title="Segments" hint={sayPerson(person)}>
        {segments.length === 0 ? (
          <Muted>In none.</Muted>
        ) : (
          <ul aria-label="Segments they are in" className="flex flex-wrap gap-1.5">
            {segments.map((name) => (
              <li key={name}>
                <RouterLink href={href(segmentPath(name))}>
                  <Badge variant="outline">{name}</Badge>
                </RouterLink>
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section
        title="What they get"
        hint="With what is published now, and before a choice of their own in Labs."
        flush
      >
        <Decisions
          {...{ project, environment }}
          tried={{ now }}
          actions={(feature) => {
            const definition = own(manifest.features, feature);
            return (
              can('draft') &&
              definition && (
                <OverrideButton
                  // Another person or value starts with a new input.
                  key={JSON.stringify([person, now.lookup(feature).value])}
                  {...{ feature, definition, shown }}
                />
              )
            );
          }}
        />
      </Section>
    </>
  );
}

function Overrides({ open }: { open: (person: Person) => void }) {
  const { content, can, href } = useScope();
  const save = useOverride();
  const [find, setFind] = useState('');
  const all = Object.entries(content).flatMap(([feature, policy]) =>
    overridesIn(policy).flatMap(({ if: { attribute, value: ids }, value }) =>
      ids.map((id) => ({ feature, attribute, id, value })),
    ),
  );
  const text = find.trim().toLowerCase();
  const found = all.filter(({ id, feature }) => `${id} ${feature}`.toLowerCase().includes(text));
  return (
    <Section title="Overrides" hint="People who have a value of their own." flush>
      {all.length === 0 ? (
        <Muted className="p-4">None. Look up somebody to give them a value.</Muted>
      ) : (
        <>
          {all.length > 10 && (
            <div className="p-4 pb-0">
              <SearchInput label="Find an override" value={find} onChange={setFind} />
            </div>
          )}
          <List aria-label="Overrides">
            {found.slice(0, 100).map(({ feature, attribute, id, value }) => (
              <ListItem
                key={`${feature} ${attribute} ${id}`}
                className="flex-row flex-wrap items-center justify-between gap-3"
              >
                <div className="min-w-0 flex-1 basis-40">
                  <p className="truncate text-sm font-medium">{id}</p>
                  <Muted>
                    <RouterLink
                      className="underline-offset-4 hover:underline"
                      href={href(`features/${encodeURIComponent(feature)}`)}
                    >
                      {feature}
                    </RouterLink>{' '}
                    is {say(value)}
                    {attribute === 'anonymousId' && ', for a visitor'}
                  </Muted>
                </div>
                <Actions>
                  <Button
                    variant="outline"
                    aria-label={`Look up ${id}`}
                    onClick={() => open({ context: { [attribute]: id } })}
                  >
                    Look up
                  </Button>
                  {can('draft') && (
                    <Ask
                      label="Remove"
                      title={`Remove the override of ${feature} for ${id}`}
                      reason={null}
                      act={() => save(feature, [attribute, id], undefined)}
                    >
                      <p>This becomes a change request. After that, the other rules decide.</p>
                    </Ask>
                  )}
                </Actions>
              </ListItem>
            ))}
          </List>
          {found.length > 100 && (
            <Muted className="p-4">The first 100 of {found.length.toLocaleString()}.</Muted>
          )}
          {found.length === 0 && <Muted className="p-4">No override matches.</Muted>}
        </>
      )}
    </Section>
  );
}

function KeepSeen({ seen, done }: { seen: Environment['seen']; done: () => Promise<unknown> }) {
  const { project, environment, manifest } = useScope();
  const session = useInject(Session);
  const path = `/admin/projects/${encodeURIComponent(project)}/environments/${encodeURIComponent(environment)}/seen`;
  const known = Object.keys(manifest.attributes);
  return (
    <Actions>
      <Ask
        label={seen ? 'Change' : 'Keep seen users'}
        title={`Keep users seen in ${environment}`}
        reason={null}
        extra={
          <>
            <Tags
              name="attributes"
              label="Attributes to keep"
              hint="None by default. Others that applications send are dropped."
              known={known}
              defaultValue={seen?.attributes ?? []}
            />
            <LabelledField id="days" label="Days to keep them after they were last seen">
              <Input
                id="days"
                name="days"
                type="number"
                min={1}
                max={365}
                required
                defaultValue={seen?.days ?? 30}
              />
            </LabelledField>
          </>
        }
        act={async (_, data) => {
          const attributes = data.getAll('attributes').map(String);
          const unknown = attributes.find((name) => !known.includes(name));
          if (unknown !== undefined)
            throw new InputError([], `This project has no attribute ${unknown}.`);
          await session.send('PUT', path, { days: Number(data.get('days')), attributes });
          await done();
        }}
      >
        <p>
          The server then stores ids of real people. Only keys for servers can send them. Tell the
          people who use your applications if you have to.
        </p>
      </Ask>
      {seen && (
        <Ask
          label="Stop keeping"
          title={`Keep nobody seen in ${environment}`}
          reason={null}
          tone="destructive"
          act={async () => {
            await session.send('PUT', path, { days: null });
            await done();
          }}
        >
          <p>This deletes the whole list now. That cannot be undone.</p>
        </Ask>
      )}
    </Actions>
  );
}

function SeenList({ open }: { open: (person: Person) => void }) {
  const { at } = useScope();
  const session = useInject(Session);
  const [text, setText] = useState('');
  const [find, setFind] = useState('');
  const [version, setVersion] = useState(0);
  const path = `${controlPath(at)}/identities`;
  return (
    <>
      <search className="p-4 pb-0">
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            setFind(text.trim());
          }}
        >
          <SearchInput label="Find an id" className="flex-1" value={text} onChange={setText} />
          <Button type="submit" variant="outline">
            Find
          </Button>
        </form>
      </search>
      <SeenPage
        key={`${version} ${find}`}
        load={(skip) =>
          session.send<Seen[]>('POST', `${path}/search`, { skip, ...(find ? { find } : {}) })
        }
        open={open}
        forget={async (who) => {
          await session.send('POST', `${path}/forget`, who);
          setVersion(version + 1);
        }}
      />
    </>
  );
}

function SeenPage({
  load,
  open,
  forget,
}: {
  load: (skip: number) => Promise<readonly Seen[]>;
  open: (person: Person) => void;
  forget: (who: { id: string } | { all: true }) => Promise<void>;
}) {
  const loaded = useLoad('seen', () => load(0));
  const count = useRef(0);
  const { older, button } = useOlder<Seen>(() => load(count.current));
  return (
    <Show loaded={loaded}>
      {(first) => {
        const all = [...first, ...older];
        count.current = all.length;
        if (all.length === 0) return <Muted className="p-4">Nobody.</Muted>;
        return (
          <>
            <List aria-label="Seen users">
              {all.map(({ id, tenantId, seenMs, attributes }) => {
                const person = {
                  context: { subjectId: id, ...(tenantId ? { tenantId } : {}), attributes },
                };
                return (
                  <ListItem
                    key={id}
                    className="flex-row flex-wrap items-center justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1 basis-40">
                      <p className="truncate text-sm font-medium">{id}</p>
                      <Muted>
                        Seen {time(seenMs)}
                        {[
                          ...(tenantId ? [`tenant ${tenantId}`] : []),
                          ...Object.entries(attributes).map(
                            ([name, value]) => `${name} ${say(value as Json)}`,
                          ),
                        ].map((part) => `, ${part}`)}
                      </Muted>
                    </div>
                    <Actions>
                      <Button
                        variant="outline"
                        aria-label={`Look up ${id}`}
                        onClick={() => open(person)}
                      >
                        Look up
                      </Button>
                      <Ask
                        label="Delete"
                        title={`Delete ${id} from the list`}
                        reason={null}
                        tone="destructive"
                        act={() => forget({ id })}
                      >
                        <p>
                          They come back when an application sends them again. An override or a
                          segment that names them stays.
                        </p>
                      </Ask>
                    </Actions>
                  </ListItem>
                );
              })}
            </List>
            <div className="flex flex-wrap gap-2 border-t p-4">
              {button(all.at(-1), first.length)}
              <Ask
                label="Delete all"
                title="Delete all seen users"
                reason={null}
                tone="destructive"
                act={() => forget({ all: true })}
              >
                <p>This empties the whole list, not only what a search found.</p>
              </Ask>
            </div>
          </>
        );
      }}
    </Show>
  );
}

function SeenUsers({ open }: { open: (person: Person) => void }) {
  const { project, environment, can } = useScope();
  const admin = useSignalValue(useInject(Session).user)?.admin;
  const projects = useInject(Projects);
  const place = useSignalValue(projects.value)
    ?.projects.find(({ name }) => name === project)
    ?.environments.find(({ name }) => name === environment);
  const seen = place?.seen;
  return (
    <Section
      title="Seen users"
      hint={
        seen
          ? `Sent by applications, and kept for ${seen.days} ${seen.days === 1 ? 'day' : 'days'}${seen.attributes.length ? ` with ${seen.attributes.join(', ')}` : ' without attributes'}.`
          : 'Users that your applications send.'
      }
      actions={admin && <KeepSeen seen={seen} done={() => projects.refresh()} />}
      flush
    >
      {!seen ? (
        <Muted className="p-4">
          Off. This environment stores nobody. You can look up any id anyway.
        </Muted>
      ) : can('identities') ? (
        <SeenList key={JSON.stringify(seen)} open={open} />
      ) : (
        <Muted className="p-4">Your role cannot see them.</Muted>
      )}
    </Section>
  );
}

export function Identities() {
  const { project, environment, manifest } = useScope();
  const session = useInject(Session);
  const overview = useSignalValue(useInject(Projects).value);
  const [given, setGiven] = useState<{ readonly person: Person; readonly n: number }>();
  const [shown, setShown] = useState<Shown>();
  const { busy, error, run } = useAction();
  const top = useRef<HTMLDivElement>(null);
  const look = (read: () => Person) =>
    run(async () => {
      const person = read();
      const { subjectId, anonymousId, tenantId } = person.context;
      if (subjectId === undefined && anonymousId === undefined)
        throw new InputError([], 'Enter the id of a user or of a visitor.');
      const setup = await loadSetup(session.client, { project, environment }, [tenantId]);
      const now = scopeFor(setup, person);
      setShown({ person, setup, now, segments: segmentsFor(setup, person) });
    });
  const open = (person: Person) => {
    setGiven({ person, n: (given?.n ?? 0) + 1 });
    top.current?.scrollIntoView({ block: 'start' });
    void look(() => person);
  };
  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void look(() => readPerson(data, manifest));
  };
  return (
    <>
      <PageHeader description="Look up one person, see what they get and why, and give them a value of their own.">
        {`Identities in ${environment}`}
      </PageHeader>
      <div ref={top}>
        <Section
          title="Look up somebody"
          hint="Decided in this browser. What you enter here is not stored."
        >
          <form key={given?.n} onSubmit={submit} className="flex flex-col items-start gap-4">
            <PersonFields
              manifest={manifest}
              tenants={overview?.projects.find(({ name }) => name === project)?.tenants ?? []}
              person={given?.person}
            />
            <Problem error={error} />
            <Button type="submit" disabled={busy}>
              Look up
            </Button>
          </form>
        </Section>
      </div>
      {shown && <Result shown={shown} />}
      <Overrides open={open} />
      <SeenUsers open={open} />
    </>
  );
}
