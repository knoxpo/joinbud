import type { SegmentMap } from '@joinbud/gate';
import {
  type DecisionChange,
  diffPolicies,
  diffSegments,
  type PolicyChange,
} from '@joinbud/gate/analysis';
import type { Draft } from '@joinbud/gate-server/control';
import { useInject, useSignalValue } from '@joinbud/react';
import { RouterLink, useRoute } from '@joinbud/react/router';
import { Badge } from '@joinbud/ui/badge';
import { Button, buttonVariants } from '@joinbud/ui/button';
import { Card } from '@joinbud/ui/card';
import { DateTime } from '@joinbud/ui/date-time';
import { Filters } from '@joinbud/ui/filters';
import { LabelledField } from '@joinbud/ui/form-fields';
import { Input } from '@joinbud/ui/input';
import { Actions, Disclosure, List, ListItem, Muted, PageHeader, Section } from '@joinbud/ui/page';
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@joinbud/ui/table';
import { Textarea } from '@joinbud/ui/textarea';
import { Timeline } from '@joinbud/ui/timeline';
import {
  CalendarClockIcon,
  CircleCheckIcon,
  CircleDotIcon,
  FilePenIcon,
  UserIcon,
} from 'lucide-react';
import { type SubmitEvent, useEffect, useId, useState } from 'react';
import { controlPath, Projects, Session, useLoad } from './api.ts';
import { People, PersonPeek, RequestPeek } from './cards.tsx';
import { choices, fits, useFilters } from './filter.ts';
import {
  Ask,
  Difference,
  Issues,
  Nothing,
  nameLink,
  Problem,
  Show,
  Tabs,
  useAction,
  useOlder,
  Warn,
} from './kit.tsx';
import {
  type MemberChange,
  SegmentChanges,
  type SegmentState,
  segmentPath,
  segmentsDiffer,
} from './members.tsx';
import { navigate } from './navigate.ts';
import { Misses, PersonFields, readPerson } from './person.tsx';
import { describe, own, readTime, say, time } from './policy.ts';
import { changedRepeats, type Repeat, type Repeats, sayRepeat } from './repeats.ts';
import { type Published, projectHref, type Scope, useScope } from './scope.tsx';
import {
  check,
  loadSetup,
  proposedBy,
  type SavedTest,
  type ServerDraft,
  segmentsWith,
  withDraft,
} from './trial.ts';
import { unlessDenied } from './usage.tsx';
import { placeName, SHARED, sayReason } from './words.ts';

const effects = {
  reassigns: 'assigns everyone anew, so people can lose or gain the value',
  moves: 'gives some people another value',
  shrinks: 'takes the value away from some people',
};

const exact = (policy: PolicyChange['before']) =>
  policy ? [JSON.stringify(policy, null, 2)] : ['Nothing'];

/** What a change request is called. */
export const nameOf = ({ title, id }: Draft) => title ?? `Change request ${id.slice(0, 8)}`;

/** What changes between two revisions, or with a change request. */
export function AllChanges({
  changes,
  before,
  after,
  ...rest
}: {
  changes: readonly PolicyChange[];
  before: SegmentState;
  after: SegmentState;
  counts?: readonly MemberChange[] | undefined;
  draft?: string | undefined;
}) {
  const times = changedRepeats(before.repeats, after.repeats);
  if (!changes.length && !times.length && !segmentsDiffer(before, after))
    return <Muted>Nothing changes.</Muted>;
  return (
    <>
      <SegmentChanges {...{ before, after, ...rest }} />
      <Changes changes={changes} />
      {times.length > 0 && (
        <List aria-label="Repeating times">
          {times.map((feature) => {
            const say = (all: Repeats = {}) => {
              const repeat = own(all, feature);
              return repeat ? sayRepeat(repeat) : ['At all times'];
            };
            return (
              <ListItem key={feature}>
                <h3 className="text-sm font-medium">When {feature} is there</h3>
                <Difference before={say(before.repeats)} after={say(after.repeats)} />
              </ListItem>
            );
          })}
        </List>
      )}
    </>
  );
}

/** What changes for each feature, in sentences. */
function Changes({ changes }: { changes: readonly PolicyChange[] }) {
  const { href } = useScope();
  if (!changes.length) return null;
  return (
    <List>
      {changes.map(({ feature, before, after, warnings }) => {
        const same = String(describe(before)) === String(describe(after));
        return (
          <ListItem key={feature}>
            <h3 className="text-sm font-medium">
              <RouterLink
                className="underline-offset-4 hover:underline"
                href={href(`features/${encodeURIComponent(feature)}`)}
              >
                {feature}
              </RouterLink>
            </h3>
            <Difference before={describe(before)} after={describe(after)} />
            {/* The sentences are for reading. What is approved is this. */}
            <Disclosure key={String(same)} defaultOpen={same} title={`Exact rules of ${feature}`}>
              <Difference before={exact(before)} after={exact(after)} />
            </Disclosure>
            {warnings.map(({ ruleId, effect }) => (
              <p key={`${ruleId} ${effect}`} className="text-sm text-destructive">
                Rule “{ruleId}” {effects[effect]}.
              </p>
            ))}
          </ListItem>
        );
      })}
    </List>
  );
}

/** Lists that somebody changed after the change request proposed members for them. */
const movedLists = ({ members = {}, replaces = {} }: ServerDraft, { newest }: Scope) =>
  Object.keys(members).filter(
    (name) => (own(replaces, name) ?? null) !== (own(newest?.members ?? {}, name)?.hash ?? null),
  );
const outdated = (draft: ServerDraft, scope: Scope) =>
  draft.base !== (scope.newest?.contentRevision ?? 0) || movedLists(draft, scope).length > 0;

function state(draft: ServerDraft, scope: Scope): string {
  if (outdated(draft, scope)) return 'Out of date';
  if (draft.schedule) return `Planned for ${time(draft.schedule.atMs)}`;
  if (draft.approvals.length >= scope.approvals) return 'Ready to publish';
  return `${draft.approvals.length} of ${scope.approvals} approvals`;
}

type Shown = ServerDraft & { readonly closedAtMs?: number | null };

function RequestTable({ list: all, label }: { list: readonly Shown[]; label: string }) {
  const scope = useScope();
  const { href, content, project } = scope;
  const [chosen, setChosen] = useFilters(['author', 'state']);
  const stateOf = (draft: Shown) => {
    if (draft.status !== 'open') return draft.status === 'published' ? 'Published' : 'Closed';
    if (outdated(draft, scope)) return 'Out of date';
    return draft.approvals.length >= scope.approvals ? 'Ready to publish' : 'Needs approvals';
  };
  const list = all.filter(
    (draft) => fits(chosen.author, ...draft.authors) && fits(chosen.state, stateOf(draft)),
  );
  return (
    <>
      <Filters
        fields={[
          {
            key: 'author',
            label: 'Author',
            icon: <UserIcon />,
            options: choices(all.flatMap(({ authors }) => authors)),
          },
          {
            key: 'state',
            label: 'State',
            icon: <CircleDotIcon />,
            options: choices(all.map(stateOf)),
          },
        ]}
        values={chosen}
        onChange={setChosen}
      />
      {list.length === 0 && <Muted>No change request matches.</Muted>}
      <Card className="py-0">
        <Table aria-label={label}>
          <TableHeader>
            <TableRow>
              <TableHead>Change request</TableHead>
              <TableHead className="max-md:hidden">Authors</TableHead>
              <TableHead>State</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {list.map((draft) => {
              const old = draft.status === 'open' && outdated(draft, scope);
              return (
                <TableRow key={draft.id}>
                  <TableCell className="whitespace-normal">
                    <RouterLink
                      className={nameLink}
                      href={href(`change-requests/${encodeURIComponent(draft.id)}`)}
                    >
                      {nameOf(draft)}
                    </RouterLink>
                    <Muted>
                      {draft.status !== 'open'
                        ? draft.description
                        : old
                          ? 'Something was published since it was made.'
                          : diffPolicies(content, draft.content)
                              .map(({ feature }) => feature)
                              .join(', ') || 'No changes'}
                    </Muted>
                  </TableCell>
                  <TableCell className="whitespace-normal text-muted-foreground max-md:hidden">
                    <People project={project} ids={draft.authors} />
                  </TableCell>
                  <TableCell className="max-sm:whitespace-normal">
                    {draft.status === 'open' ? (
                      <Badge variant={old ? 'warning' : 'secondary'}>{state(draft, scope)}</Badge>
                    ) : (
                      <>
                        <Badge variant="secondary">
                          {draft.status === 'published' ? 'Published' : 'Closed'}
                        </Badge>
                        {draft.closedAtMs && (
                          <Muted className="mt-1">{time(draft.closedAtMs)}</Muted>
                        )}
                      </>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </Card>
    </>
  );
}

function RequestTabs() {
  const { href } = useScope();
  return (
    <Tabs
      label="Change requests"
      tabs={[
        [href('change-requests'), 'Open'],
        [href('scheduled'), 'Scheduled'],
        [href('change-requests/closed'), 'Closed'],
      ]}
    />
  );
}

export function Drafts() {
  const { client, href } = useScope();
  const drafts = useLoad(href('drafts'), () => client.drafts());
  return (
    <>
      <PageHeader description="Changes that wait for an approval or for somebody to publish them.">
        Change requests
      </PageHeader>
      <RequestTabs />
      <Show loaded={drafts}>
        {(all) => {
          const list = all.filter(({ schedule }) => !schedule);
          return list.length === 0 ? (
            <Nothing icon={<FilePenIcon />} title="No open change requests">
              <p>Change the rules of a feature to start one.</p>
              <RouterLink href={href('')}>Features</RouterLink>
            </Nothing>
          ) : (
            <RequestTable list={list} label="Open change requests" />
          );
        }}
      </Show>
    </>
  );
}

/** What publishes itself, the next one first. */
export function Scheduled() {
  const scope = useScope();
  const { client, href, project, environment, tenant } = scope;
  const drafts = useLoad(href('drafts'), () => client.drafts());
  return (
    <>
      <PageHeader description="Changes that the server publishes by itself. One that is out of date by then stays open instead.">
        Scheduled
      </PageHeader>
      <RequestTabs />
      <Show loaded={drafts}>
        {(all) => {
          const list = all
            .flatMap((draft) => (draft.schedule ? [{ draft, plan: draft.schedule }] : []))
            .sort((a, b) => a.plan.atMs - b.plan.atMs);
          return list.length === 0 ? (
            <Nothing icon={<CalendarClockIcon />} title="Nothing is planned">
              <p>Open an approved change request and choose “Publish later”.</p>
              <RouterLink href={href('change-requests')}>Change requests</RouterLink>
            </Nothing>
          ) : (
            <Timeline
              label="Scheduled"
              entries={list.map(({ draft, plan }) => ({
                key: draft.id,
                atMs: plan.atMs,
                icon: <CalendarClockIcon />,
                children: (
                  <>
                    <p className="flex flex-wrap items-center gap-2">
                      <RequestPeek {...{ project, environment, tenant }} id={draft.id}>
                        {nameOf(draft)}
                      </RequestPeek>
                      {outdated(draft, scope) && <Badge variant="warning">Out of date</Badge>}
                    </p>
                    <Muted>
                      Planned by <PersonPeek project={project} id={plan.by} />: {plan.reason}
                    </Muted>
                  </>
                ),
              }))}
            />
          );
        }}
      </Show>
    </>
  );
}

export function ClosedDrafts() {
  const { project, environment, tenant, href } = useScope();
  const session = useInject(Session);
  const places = ['projects', project, 'environments', environment];
  if (tenant !== undefined) places.push('tenants', tenant);
  const path = `/${places.map(encodeURIComponent).join('/')}/closed-drafts`;
  const loaded = useLoad(path, () => session.send<Shown[]>('GET', path));
  const { older, button } = useOlder<Shown>(({ closedAtMs }) =>
    session.send('GET', `${path}?before=${closedAtMs ?? 0}`),
  );
  return (
    <>
      <PageHeader description="What was published, and what was closed without that.">
        Change requests
      </PageHeader>
      <RequestTabs />
      <Show loaded={loaded}>
        {(first) =>
          first.length === 0 ? (
            <Nothing icon={<FilePenIcon />} title="No closed change requests">
              <RouterLink href={href('change-requests')}>Open change requests</RouterLink>
            </Nothing>
          ) : (
            <>
              <RequestTable list={[...first, ...older]} label="Closed change requests" />
              {button(older.at(-1) ?? first.at(-1), first.length)}
            </>
          )
        }
      </Show>
    </>
  );
}

/** Addresses from before change requests had their name. */
export function MovedDrafts() {
  const { href } = useScope();
  const id = useRoute().match.params.draft;
  const to = href(`change-requests${id === undefined ? '' : `/${encodeURIComponent(id)}`}`);
  useEffect(() => void navigate(to, { history: 'replace' }), [to]);
  return null;
}

/** The title and the reason of a change request. */
export function AboutFields({ draft }: { draft?: Draft | undefined }) {
  const id = useId();
  return (
    <>
      <LabelledField id={`${id}-title`} label="Title (optional)">
        <Input
          id={`${id}-title`}
          name="title"
          defaultValue={draft?.title}
          maxLength={256}
          autoComplete="off"
        />
      </LabelledField>
      <LabelledField id={`${id}-why`} label="Description (optional)" hint="For whoever reviews it.">
        <Textarea
          id={`${id}-why`}
          name="description"
          defaultValue={draft?.description}
          maxLength={4096}
          rows={3}
        />
      </LabelledField>
    </>
  );
}
export const readAbout = (data: FormData) => ({
  title: String(data.get('title') ?? '').trim(),
  description: String(data.get('description') ?? '').trim(),
});

function Simulation({ draft }: { draft: Draft }) {
  const { client, manifest, tenant, environment, project } = useScope();
  const projects = useSignalValue(useInject(Projects).value)?.projects;
  const tenants = projects?.find(({ name }) => name === project)?.tenants ?? [];
  const [changes, setChanges] = useState<readonly DecisionChange[]>();
  const { busy, error, run } = useAction();
  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void run(async () => {
      const { context } = readPerson(data, manifest);
      const complete = { nowMs: Date.now(), ...context, environment };
      setChanges(await client.simulate(draft.id, [complete]));
    });
  };
  return (
    <Section
      title="Try it"
      hint="Describe somebody, and see which of their features this change request would change. Nothing is stored."
    >
      <form onSubmit={submit} className="flex flex-col items-start gap-4">
        <PersonFields manifest={manifest} tenants={tenant === undefined ? tenants : null} />
        <Problem error={error} />
        <Button type="submit" variant="outline" disabled={busy}>
          Simulate
        </Button>
      </form>
      <div role="status">
        {changes && (
          <>
            {changes.length === 0 && <p>Nothing changes for them.</p>}
            {changes.length > 0 && (
              <Table className="max-md:**:data-[slot^=table-]:whitespace-normal">
                <TableCaption className="mt-0 mb-2 caption-top text-left">
                  What changes for them
                </TableCaption>
                <TableHeader>
                  <TableRow>
                    <TableHead scope="col">Feature</TableHead>
                    <TableHead scope="col">Now</TableHead>
                    <TableHead scope="col">With this change</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {changes.map(({ feature, before, after }) => (
                    <TableRow key={feature}>
                      <TableHead scope="row">{feature}</TableHead>
                      {[before, after].map((decision, i) => (
                        <TableCell key={i === 0 ? 'before' : 'after'}>
                          {say(decision.value)}{' '}
                          <span className="text-muted-foreground">
                            ({sayReason(decision.reason)})
                          </span>
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </>
        )}
      </div>
    </Section>
  );
}

/** Saved tests with this change request. They inform the people who review it, and stop nothing. */
function SavedTests({ draft }: { draft: ServerDraft }) {
  const { project, environment, tenant, href, at } = useScope();
  const session = useInject(Session);
  const parts = ['projects', project, 'environments', environment, 'tests'];
  const path = `/admin/${parts.map(encodeURIComponent).join('/')}`;
  const loaded = useLoad(href(`tests/${draft.digest}`), async () => {
    const all = await session.send<SavedTest[]>('GET', path).catch(unlessDenied);
    const tests = all?.filter(({ context }) => !tenant || context.tenantId === tenant) ?? [];
    if (!tests.length) return [];
    const now = await loadSetup(session.client, { project, environment }, [
      tenant,
      ...tests.map(({ context }) => context.tenantId),
    ]);
    const segments = await segmentsWith(now, draft, proposedBy(session, at, draft.id));
    const next = withDraft(now, draft.content, tenant, segments);
    return tests.map((test) => ({
      name: test.name,
      misses: check(next, test),
      before: check(now, test).length > 0,
    }));
  });
  if (loaded.value?.length === 0) return null;
  return (
    <Section
      title="Saved tests"
      hint="They never stop a change request. Look at the ones that fail before you approve or publish."
    >
      <Show loaded={loaded}>
        {(results) => {
          const failed = results.filter(({ misses }) => misses.length > 0);
          return (
            <>
              <p className={failed.length ? 'text-destructive' : undefined}>
                {failed.length === 0
                  ? `${results.length} of ${results.length} pass with this change.`
                  : `${failed.length} of ${results.length} fail with this change.`}
              </p>
              {failed.length > 0 && (
                <ul className="flex flex-col gap-2 text-sm" aria-label="Failing tests">
                  {failed.map(({ name, misses, before }) => (
                    <li key={name}>
                      <span className="font-medium">{name}</span>
                      {before && <Muted>It fails without this change too.</Muted>}
                      <Misses misses={misses} />
                    </li>
                  ))}
                </ul>
              )}
              <RouterLink
                className="w-fit text-sm"
                href={projectHref(project, `/test?environment=${encodeURIComponent(environment)}`)}
              >
                Tests of {environment}
              </RouterLink>
            </>
          );
        }}
      </Show>
    </Section>
  );
}

function Review({ draft, reload }: { draft: ServerDraft; reload: () => Promise<void> }) {
  const scope = useScope();
  const { client, can, href, approvals, newest, environment, tenant } = scope;
  const session = useInject(Session);
  const me = useSignalValue(session.user)?.name ?? '';
  const [clash, setClash] = useState<readonly string[]>([]);
  const { busy, error, run } = useAction();
  const old = outdated(draft, scope);
  const { id, digest } = draft;
  const wrote = draft.authors.includes(me);
  const approved = draft.approvals.some(({ by }) => by === me);
  const ready = !old && draft.approvals.length >= approvals;

  /** Applies only what the draft changed to what is published now. */
  const rebase = () =>
    run(async () => {
      const from: Published | undefined = draft.base
        ? await client.revision(draft.base)
        : undefined;
      const base = from?.content ?? {};
      const mine = diffPolicies(base, draft.content);
      const theirs = new Set(diffPolicies(base, scope.content).map(({ feature }) => feature));
      const next = { ...scope.content };
      for (const { feature, after } of mine) {
        if (after) next[feature] = after;
        else delete next[feature];
      }
      const old = from?.segments ?? {};
      const now = newest?.segments ?? {};
      const changed = diffSegments(old, draft.segments ?? {});
      const other = new Set(diffSegments(old, now).map(({ segment }) => segment));
      const segments: Record<string, SegmentMap[string]> = { ...now };
      for (const { segment } of changed) {
        const after = draft.segments?.[segment];
        if (after) segments[segment] = after;
        else delete segments[segment];
      }
      const repeats: Record<string, Repeat> = { ...newest?.repeats };
      const moves = changedRepeats(from?.repeats, draft.repeats);
      const since = new Set(changedRepeats(from?.repeats, newest?.repeats));
      for (const name of moves) {
        const after = own(draft.repeats ?? {}, name);
        if (after) repeats[name] = after;
        else delete repeats[name];
      }
      // People who were added or removed since stay so, unless this one says otherwise.
      const members: Record<string, unknown> = {};
      const replaces: Record<string, string | null> = {};
      const moved = movedLists(draft, scope);
      const path = controlPath(scope.at);
      for (const name of Object.keys(draft.members ?? {})) {
        if (!Object.hasOwn(segments, name)) continue;
        members[name] = draft.members?.[name];
        if (!moved.includes(name)) continue;
        const proposal = await proposedBy(session, scope.at, id)(name);
        const [before, after] = [new Set(proposal.replaces), new Set(proposal.members)];
        const now = await session.send<{ members: string[] }>(
          'GET',
          `${path}/${segmentPath(name)}/members`,
        );
        const list = new Set(now.members);
        for (const one of after) if (!before.has(one)) list.add(one);
        for (const one of before) if (!after.has(one)) list.delete(one);
        members[name] = await session.send('POST', `${path}/lists`, { members: [...list] });
        replaces[name] = newest?.members?.[name]?.hash ?? null;
      }
      await session.send('PUT', `${path}/drafts/${encodeURIComponent(id)}`, {
        digest,
        features: next,
        base: newest?.contentRevision ?? 0,
        segments,
        members,
        replaces,
        repeats,
      });
      setClash([
        ...mine.map(({ feature }) => feature).filter((feature) => theirs.has(feature)),
        ...changed.filter(({ segment }) => other.has(segment)).map(({ segment }) => segment),
        ...moves.filter((name) => since.has(name)).map((name) => `the times of ${name}`),
      ]);
      await reload();
    });
  // Whatever fails may be out of date, so the current state is shown with the message.
  const acting = async (action: () => Promise<unknown>) => {
    try {
      await action();
    } catch (failure) {
      void Promise.all([scope.reload(), reload()]).catch(() => undefined);
      throw failure;
    }
  };
  return (
    <Section title="Review">
      {clash.length > 0 && (
        <Warn>
          Somebody else changed {clash.join(', ')} too. This one replaces those changes, so check
          them.
        </Warn>
      )}
      {draft.approvals.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm">
          {draft.approvals.map(({ by, atMs, note }) => (
            <li key={by} className="flex gap-2">
              <CircleCheckIcon className="mt-0.5 size-4 shrink-0 text-success" />
              <span>
                {by} approved on {time(atMs)}
                {note && `: ${note}`}
              </span>
            </li>
          ))}
        </ul>
      )}
      {old ? (
        <>
          <p>
            Something was published since this was made. Bring it up to date before anything else.
            That keeps what this change request changes and takes everything else from what is
            published. Approvals are given again.
          </p>
          <Problem error={error} />
          {can('draft') && (
            <Actions>
              <Button disabled={busy} onClick={rebase}>
                Bring up to date
              </Button>
            </Actions>
          )}
        </>
      ) : (
        <p>
          {draft.approvals.length} of {approvals} needed approvals.{' '}
          {can('approve') && wrote && approvals > 0
            ? 'You wrote part of this change request, so somebody else has to approve it.'
            : ''}
          {draft.schedule &&
            ` ${draft.schedule.by} planned it for ${time(draft.schedule.atMs)}: ${draft.schedule.reason}`}
        </p>
      )}
      <Actions>
        {!old && can('approve') && !wrote && !approved && (
          <Ask
            label="Approve"
            title="Approve this change request"
            reason="Note"
            optional
            tone="default"
            act={(note) =>
              acting(async () => {
                await client.approve(id, digest, note || undefined);
                await reload();
              })
            }
          >
            <p>The approval is for exactly these changes. A later change removes it.</p>
          </Ask>
        )}
        {ready && can('publish') && (
          <>
            <Ask
              label="Publish"
              title={`Publish to ${tenant ?? placeName(environment)}`}
              tone="default"
              act={(reason) =>
                acting(async () => {
                  await client.publish(id, newest?.revision ?? 0, reason, digest);
                  await scope.reload();
                  await navigate(href('history'));
                })
              }
            >
              <p>
                {environment === SHARED
                  ? 'Every environment gets these segments at once, or none if one cannot use them.'
                  : 'Applications get the new rules as soon as they ask for them.'}
              </p>
            </Ask>
            {draft.schedule ? (
              <Ask
                label="Cancel the plan"
                title="Do not publish it later"
                act={(reason) =>
                  acting(async () => {
                    await client.schedule(id, undefined, reason, digest);
                    await reload();
                  })
                }
              >
                <p>The change request stays open.</p>
              </Ask>
            ) : (
              <Ask
                label="Publish later"
                title="Publish later"
                extra={<DateTime name="at" label="When" required />}
                act={(reason, data) =>
                  acting(async () => {
                    const at = readTime(String(data.get('at')), []);
                    await client.schedule(id, at, reason, digest);
                    await reload();
                  })
                }
              >
                <p>If something else is published before, this change request stays open.</p>
              </Ask>
            )}
          </>
        )}
        {can('draft') && (
          <Ask
            label="Close"
            title="Close this change request"
            reason={null}
            tone="destructive"
            act={() =>
              acting(async () => {
                await client.archiveDraft(id);
                await navigate(href('change-requests'));
              })
            }
          >
            <p>It closes without being published. It cannot be opened again.</p>
          </Ask>
        )}
      </Actions>
    </Section>
  );
}

const nothing: Pick<Published, 'content' | 'segments' | 'shared' | 'repeats'> = { content: {} };

export function DraftPage() {
  const { client, content, newest, href, can, project, environment } = useScope();
  const id = useRoute().match.params.draft ?? '';
  const loaded = useLoad(href(`drafts/${id}`), async () => {
    const draft: ServerDraft = await client.draft(id);
    if (draft.status === 'open') {
      const checked: Awaited<ReturnType<typeof client.validate>> & {
        readonly memberChanges?: readonly MemberChange[];
      } = await client.validate(id);
      return { draft, issues: checked.issues, counts: checked.memberChanges, base: undefined };
    }
    // A closed one is shown against what it was made for.
    const base: typeof nothing = draft.base ? await client.revision(draft.base) : nothing;
    return { draft, issues: [], counts: undefined, base };
  });
  const { value } = loaded;
  const edit = value?.draft.status === 'open' && can('draft') && (
    <Ask
      label="Edit title"
      title="Title and description"
      reason={null}
      extra={<AboutFields draft={value.draft} />}
      act={async (_, data) => {
        const { digest, content, base } = value.draft;
        await client.updateDraft(id, digest, content, base, readAbout(data));
        await loaded.reload();
      }}
    >
      {value.draft.approvals.length > 0 && <p>Approvals are given again after this.</p>}
    </Ask>
  );
  return (
    <>
      <PageHeader actions={edit}>{value ? nameOf(value.draft) : 'Change request'}</PageHeader>
      <Show loaded={loaded}>
        {({ draft, issues, counts, base = { ...newest, content } }) => {
          // From the content whose digest is approved, not from another answer of the server.
          const changes = diffPolicies(base.content, draft.content);
          const open = draft.status === 'open';
          const changed = diffSegments(base.segments ?? {}, draft.segments ?? {});
          return (
            <>
              <div className="flex flex-col gap-2">
                <Muted>
                  By <People project={project} ids={draft.authors} />.{' '}
                  {draft.status === 'published' && 'It was published.'}
                  {draft.status === 'archived' && 'It was closed without being published.'}
                </Muted>
                {draft.description && (
                  <p className="text-sm whitespace-pre-wrap">{draft.description}</p>
                )}
              </div>
              {issues.length > 0 && (
                <Warn>
                  <p>These rules do not fit the definitions, so they cannot be published.</p>
                  <Issues issues={issues} />
                </Warn>
              )}
              <Section title="Changes">
                <AllChanges
                  changes={changes}
                  before={base}
                  // Shared segments and members that nobody proposes stay as they are.
                  after={{ ...draft, shared: base.shared }}
                  counts={counts}
                  draft={open ? id : undefined}
                />
                {open && can('draft') && (
                  <ul
                    className="flex flex-wrap gap-2 empty:hidden"
                    aria-label="Edit in this change request"
                  >
                    {changes.map(({ feature }) => (
                      <li key={feature}>
                        <RouterLink
                          className={buttonVariants({ variant: 'outline' })}
                          href={href(`features/${encodeURIComponent(feature)}`, { draft: id })}
                        >
                          Edit {feature}
                        </RouterLink>
                      </li>
                    ))}
                    {changed
                      .filter(({ after }) => after)
                      .map(({ segment }) => (
                        <li key={`segment ${segment}`}>
                          <RouterLink
                            className={buttonVariants({ variant: 'outline' })}
                            href={href(segmentPath(segment), { draft: id })}
                          >
                            Edit segment {segment}
                          </RouterLink>
                        </li>
                      ))}
                  </ul>
                )}
              </Section>
              {open && (
                <>
                  {issues.length === 0 && environment !== SHARED && <SavedTests draft={draft} />}
                  <Review draft={draft} reload={loaded.reload} />
                  {can('simulate') && environment !== SHARED && <Simulation draft={draft} />}
                </>
              )}
            </>
          );
        }}
      </Show>
    </>
  );
}
