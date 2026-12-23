// Tries features for somebody, and keeps what they should get as tests.
import type { FeatureManifest, FeatureScope } from '@joinbud/gate';
import { useInject } from '@joinbud/react';
import { RouterLink, useRoute } from '@joinbud/react/router';
import { Badge } from '@joinbud/ui/badge';
import { Button } from '@joinbud/ui/button';
import { Choice } from '@joinbud/ui/form-fields';
import {
  Actions,
  Disclosure,
  FieldGrid,
  List,
  ListItem,
  Muted,
  PageHeader,
  Section,
} from '@joinbud/ui/page';
import { type ReactNode, type SubmitEvent, useState } from 'react';
import { type Project, Session, useLoad } from './api.ts';
import { nameOf } from './drafts.tsx';
import { Ask, nameLink, Problem, Show, useAction } from './kit.tsx';
import { navigate } from './navigate.ts';
import { WithProject } from './overview.tsx';
import { Misses, PersonFields, readPerson, sayPerson } from './person.tsx';
import { InputError, say, time } from './policy.ts';
import { projectHref, scopeHref } from './scope.tsx';
import {
  check,
  loadSetup,
  type Person,
  proposedBy,
  type SavedTest,
  type ServerDraft,
  scopeFor,
  segmentsWith,
  withDraft,
} from './trial.ts';
import { sayReason, sayStep } from './words.ts';

interface Tried {
  readonly person: Person;
  readonly now: FeatureScope;
  /** With what it is compared. */
  readonly other?: { readonly name: string; readonly scope: FeatureScope } | undefined;
}

export function Decisions({
  project,
  environment,
  name = environment,
  tried,
  actions,
}: {
  project: string;
  environment: string;
  /** What somebody can do about a feature. */
  actions?: (feature: string) => ReactNode;
  /** Whose values come first. */
  name?: string;
  tried: Pick<Tried, 'now' | 'other'>;
}) {
  const { now, other } = tried;
  const line = (scope: FeatureScope, key: string) => {
    const { value, reason } = scope.lookup(key);
    return (
      <>
        <span className="font-medium">{say(value)}</span>{' '}
        <span className="text-muted-foreground">({sayReason(reason)})</span>
      </>
    );
  };
  return (
    <List aria-label="What they get">
      {Object.keys(now.manifest.features).map((key) => {
        const differs =
          other &&
          JSON.stringify(now.lookup(key).value) !== JSON.stringify(other.scope.lookup(key).value);
        return (
          <ListItem key={key} className="text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <RouterLink
                className={nameLink}
                href={scopeHref({ project, environment }, `features/${encodeURIComponent(key)}`)}
              >
                {key}
              </RouterLink>
              {differs && <Badge variant="warning">Different</Badge>}
              {actions && <span className="ml-auto">{actions(key)}</span>}
            </div>
            <p>
              {other && `${name}: `}
              {line(now, key)}
            </p>
            {other && (
              <p>
                {other.name}: {line(other.scope, key)}
              </p>
            )}
            <Disclosure title={`Why ${key}`}>
              <ol className="ml-4 list-decimal text-muted-foreground">
                {now.explain(key).steps.map((step, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: the steps never change.
                  <li key={i}>{sayStep(step)}</li>
                ))}
              </ol>
            </Disclosure>
          </ListItem>
        );
      })}
    </List>
  );
}

/** Asks for a name, and for the values that features should have. */
function SaveTest({
  tried: { person, now },
  save,
}: {
  tried: Tried;
  save: (name: string, test: object) => Promise<unknown>;
}) {
  return (
    <Ask
      label="Save as a test"
      title="Save as a test"
      reason="Name of the test"
      extra={
        <div className="-mx-1 grid max-h-72 gap-4 overflow-y-auto px-1 pb-1">
          {Object.entries(now.manifest.features).map(([key, definition]) => {
            const { value } = now.lookup(key);
            const values =
              definition.kind === 'boolean'
                ? [true, false]
                : definition.kind === 'variant'
                  ? definition.variants
                  : [value];
            return (
              <Choice
                key={key}
                label={key}
                name={`expect.${key}`}
                defaultValue=""
                options={[
                  ['', 'Not checked'],
                  ...values.map(
                    (one) =>
                      [
                        JSON.stringify(one),
                        `Should be ${say(one)}${one === value ? ', as now' : ''}`,
                      ] as const,
                  ),
                ]}
              />
            );
          })}
        </div>
      }
      act={(name, data) => {
        const expect = Object.keys(now.manifest.features).flatMap((key) => {
          const text = String(data.get(`expect.${key}`) ?? '');
          return text ? [[key, JSON.parse(text)] as const] : [];
        });
        if (!expect.length) throw new InputError([], 'Choose what at least one feature should be.');
        return save(name.trim(), {
          context: person.context,
          ...(person.preferences ? { preferences: person.preferences } : {}),
          expect: Object.fromEntries(expect),
        });
      }}
    >
      <p>
        {sayPerson(person)}. This is stored on the server, for everybody who may read the
        environment. A test with the same name is replaced.
      </p>
    </Ask>
  );
}

function Saved({
  tests,
  load,
  mayChange,
  open,
  remove,
}: {
  tests: readonly SavedTest[];
  load: () => ReturnType<typeof loadSetup>;
  mayChange: boolean;
  open: (test: SavedTest) => void;
  remove: (name: string) => Promise<unknown>;
}) {
  const loaded = useLoad(JSON.stringify(tests), async () => {
    const setup = await load();
    return new Map(tests.map((test) => [test.name, check(setup, test)]));
  });
  return (
    <Show loaded={loaded}>
      {(results) => {
        const failed = [...results.values()].filter((misses) => misses.length).length;
        return (
          <>
            <p className={`px-4 pt-4 text-sm ${failed ? 'text-destructive' : ''}`}>
              {failed
                ? `${failed} of ${tests.length} fail with what is published.`
                : `${tests.length} of ${tests.length} pass with what is published.`}
            </p>
            <List aria-label="Saved tests">
              {tests.map((test) => {
                const misses = results.get(test.name) ?? [];
                return (
                  <ListItem
                    key={test.name}
                    className="flex-row flex-wrap items-start justify-between gap-3"
                  >
                    <div className="flex min-w-0 flex-1 basis-60 flex-col gap-1">
                      <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
                        {test.name}
                        <Badge variant={misses.length ? 'destructive' : 'secondary'}>
                          {misses.length ? 'Fails' : 'Passes'}
                        </Badge>
                      </span>
                      <Muted>{sayPerson(test)}</Muted>
                      {misses.length ? (
                        <Misses misses={misses} />
                      ) : (
                        <Muted>
                          {Object.entries(test.expect)
                            .map(([key, value]) => `${key} is ${say(value)}`)
                            .join(', ')}
                        </Muted>
                      )}
                      <Muted>
                        Saved by {test.savedBy} on {time(test.atMs)}
                      </Muted>
                    </div>
                    <Actions>
                      <Button
                        variant="outline"
                        aria-label={`Try ${test.name}`}
                        onClick={() => open(test)}
                      >
                        Try
                      </Button>
                      {mayChange && (
                        <Ask
                          label="Remove"
                          title={`Remove the test ${test.name}`}
                          reason={null}
                          tone="destructive"
                          act={() => remove(test.name)}
                        >
                          <p>It is no longer checked on change requests.</p>
                        </Ask>
                      )}
                    </Actions>
                  </ListItem>
                );
              })}
            </List>
          </>
        );
      }}
    </Show>
  );
}

interface Loaded {
  readonly manifest: FeatureManifest;
  readonly tests: readonly SavedTest[];
  readonly drafts: readonly ServerDraft[];
  readonly permissions: readonly string[];
}

function TestOf({ project, environment }: { project: Project; environment: string }) {
  const { name } = project;
  const session = useInject(Session);
  const place = ['projects', name, 'environments', environment, 'tests'];
  const path = `/admin/${place.map(encodeURIComponent).join('/')}`;
  const loaded = useLoad(path, async (): Promise<Loaded> => {
    const client = session.client({ project: name, environment });
    const access = `/admin/access/${encodeURIComponent(name)}/${encodeURIComponent(environment)}`;
    const [manifest, tests, drafts, permissions] = await Promise.all([
      client.manifest(),
      session.send<SavedTest[]>('GET', path),
      client.drafts(),
      session.send<string[]>('GET', access),
    ]);
    return { manifest, tests, drafts, permissions };
  });
  const [against, setAgainst] = useState('');
  const [tried, setTried] = useState<Tried>();
  const [given, setGiven] = useState<SavedTest>();
  const { busy, error, run } = useAction();
  const others = project.environments.filter((one) => one.name !== environment);

  const attempt = (read: () => Person, drafts: Loaded['drafts']) =>
    run(async () => {
      const person = read();
      const load = (environment: string) =>
        loadSetup(session.client, { project: name, environment }, [person.context.tenantId]);
      const setup = await load(environment);
      const now = scopeFor(setup, person);
      const draft = drafts.find(({ id }) => `draft ${id}` === against);
      const place = others.find((one) => `environment ${one.name}` === against)?.name;
      const other = draft
        ? {
            name: nameOf(draft),
            scope: scopeFor(
              withDraft(
                setup,
                draft.content,
                undefined,
                await segmentsWith(
                  setup,
                  draft,
                  proposedBy(session, { project: name, environment }, draft.id),
                ),
              ),
              person,
            ),
          }
        : place === undefined
          ? undefined
          : { name: place, scope: scopeFor(await load(place), person) };
      setTried({ person, now, other });
    });

  return (
    <Show loaded={loaded}>
      {({ manifest, tests, drafts, permissions }) => {
        const mayChange = permissions.includes('draft');
        const submit = (event: SubmitEvent<HTMLFormElement>) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          void attempt(() => readPerson(data, manifest), drafts);
        };
        return (
          <>
            <Section
              title="Describe somebody"
              hint="Use invented people, and not real ones, because a saved test stays on the server."
            >
              <form
                key={given ? `${given.name} ${given.atMs}` : ''}
                onSubmit={submit}
                className="flex flex-col items-start gap-4"
              >
                <FieldGrid className="w-full">
                  <Choice
                    label="Environment"
                    value={environment}
                    onChange={(next) =>
                      void navigate(
                        projectHref(name, `/test?environment=${encodeURIComponent(next)}`),
                      )
                    }
                    options={project.environments.map((one) => one.name)}
                  />
                  <Choice
                    label="Compare with"
                    value={against}
                    onChange={setAgainst}
                    options={[
                      ['', 'Nothing'],
                      ...others.map((one) => [`environment ${one.name}`, one.name] as const),
                      ...drafts.map((one) => [`draft ${one.id}`, nameOf(one)] as const),
                    ]}
                  />
                </FieldGrid>
                <PersonFields
                  manifest={manifest}
                  tenants={project.tenants}
                  person={given}
                  everything
                />
                <Problem error={error} />
                <Button type="submit" disabled={busy}>
                  Try
                </Button>
              </form>
            </Section>
            <div role="status" className="empty:hidden">
              {tried && (
                <Section
                  title="What they get"
                  hint={sayPerson(tried.person)}
                  flush
                  actions={
                    mayChange && (
                      <SaveTest
                        tried={tried}
                        save={async (test, body) => {
                          await session.send('PUT', `${path}/${encodeURIComponent(test)}`, body);
                          await loaded.reload();
                        }}
                      />
                    )
                  }
                >
                  <Decisions project={name} environment={environment} tried={tried} />
                </Section>
              )}
            </div>
            <Section
              title="Saved tests"
              hint={`Checked with every change request for ${environment}. A failing one is shown to the people who review it, and does not stop them.`}
              flush
            >
              {tests.length === 0 ? (
                <Muted className="p-4">
                  None yet. Try somebody, and save what they should get.
                </Muted>
              ) : (
                <Saved
                  tests={tests}
                  mayChange={mayChange}
                  load={() =>
                    loadSetup(
                      session.client,
                      { project: name, environment },
                      tests.map(({ context }) => context.tenantId),
                    )
                  }
                  open={(test) => {
                    setGiven(test);
                    void attempt(() => test, drafts);
                  }}
                  remove={async (test) => {
                    await session.send('DELETE', `${path}/${encodeURIComponent(test)}`);
                    await loaded.reload();
                  }}
                />
              )}
            </Section>
          </>
        );
      }}
    </Show>
  );
}

export function TestPage() {
  const chosen = useRoute().match.queryParamMap.get('environment');
  return (
    <>
      <PageHeader description="See what every feature decides for somebody, and why. Your browser works it out as an application would. Nothing is counted or published.">
        Test
      </PageHeader>
      <WithProject>
        {(project) => {
          const known = project.environments.map(({ name }) => name);
          const environment = known.find((name) => name === chosen) ?? known[0];
          return environment === undefined ? (
            <Muted>Add an environment first.</Muted>
          ) : (
            <TestOf
              key={`${project.name} ${environment}`}
              project={project}
              environment={environment}
            />
          );
        }}
      </WithProject>
    </>
  );
}
