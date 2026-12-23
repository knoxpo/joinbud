// Groups of people with a name: by rules, or as a list whose members come from somewhere else.
import { field, form, group } from '@joinbud/forms';
import type { ListSegment } from '@joinbud/gate';
import { useInject, useSignalValue } from '@joinbud/react';
import { RouterLink, useRoute } from '@joinbud/react/router';
import { Badge } from '@joinbud/ui/badge';
import { Button, buttonVariants } from '@joinbud/ui/button';
import { Card, CardContent } from '@joinbud/ui/card';
import { FieldGroup } from '@joinbud/ui/field';
import { Filters } from '@joinbud/ui/filters';
import {
  Choice,
  LabelledField,
  SearchInput,
  SelectField,
  TextField,
} from '@joinbud/ui/form-fields';
import { Input } from '@joinbud/ui/input';
import {
  Actions,
  CopyField,
  Disclosure,
  Facts,
  FieldGrid,
  List,
  ListItem,
  Muted,
  PageHeader,
  Section,
} from '@joinbud/ui/page';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@joinbud/ui/table';
import { Textarea } from '@joinbud/ui/textarea';
import { DownloadIcon, ShapesIcon, ToggleLeftIcon, UsersRoundIcon } from 'lucide-react';
import { type ReactNode, type SubmitEvent, useId, useState } from 'react';
import { controlPath, Projects, Session, useLoad } from './api.ts';
import { condition, When } from './condition.tsx';
import { readCsv } from './csv.ts';
import { nameOf } from './drafts.tsx';
import { choices, fits, useFilters } from './filter.ts';
import {
  Ask,
  Create,
  download,
  Form,
  Nothing,
  nameLink,
  need,
  Problem,
  reading,
  Show,
  useAction,
  useForm,
  Warn,
} from './kit.tsx';
import { KnownValues, SegmentNames, useLoadKnown } from './known.ts';
import { Ids, sayMembers, segmentPath } from './members.tsx';
import { navigate } from './navigate.ts';
import { useStates } from './overview.tsx';
import {
  type ConditionForm,
  conditionForm,
  InputError,
  identityNames,
  own,
  readCondition,
  type Segment,
  type Segments as SegmentsByName,
  sayCondition,
  segmentsIn,
} from './policy.ts';
import { projectHref, type Scope, scopeHref, useScope } from './scope.tsx';
import type { ServerDraft } from './trial.ts';
import { placeName, SHARED } from './words.ts';

const text = () => field<string>();
export const isList = (segment: Segment): segment is Exclude<Segment, { if: unknown }> =>
  !('if' in segment);
/** As the engine accepts names. */
const namePattern = /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/;
const most = 50_000;

/** Whether the segments of this environment are changed somewhere else. */
export function useElsewhere(): boolean {
  const { project, environment } = useScope();
  const overview = useSignalValue(useInject(Projects).value);
  const shared = overview?.projects.find(({ name }) => name === project)?.sharedSegments;
  return environment !== SHARED && Boolean(shared);
}

interface Use {
  readonly environment: string;
  /** One of both. */
  readonly feature?: string;
  readonly segment?: string;
}

/** What uses each segment. For shared ones that is in every environment somebody may read. */
function useUses(): ReadonlyMap<string, readonly Use[]> {
  const { project, environment, content, segments } = useScope();
  const overview = useSignalValue(useInject(Projects).value);
  const shared = environment === SHARED;
  const names = overview?.projects.find(({ name }) => name === project)?.environments ?? [];
  const states = useStates(project, shared ? names.map(({ name }) => name) : []);
  const found = new Map<string, Use[]>();
  const add = (use: Use, part: unknown) => {
    for (const name of segmentsIn(part)) found.set(name, [...(found.get(name) ?? []), use]);
  };
  for (const [segment, one] of Object.entries(segments)) add({ environment, segment }, one);
  const places = shared
    ? (states.value ?? []).map(([name, state]) => [name, state?.newest?.content ?? {}] as const)
    : [[environment, content] as const];
  for (const [environment, features] of places)
    for (const [feature, policy] of Object.entries(features)) add({ environment, feature }, policy);
  return found;
}

/** Writes segments into a change request, a new one or one that is open. */
async function propose(
  { at, content, newest }: Scope,
  session: { send<T>(method: string, path: string, body?: object): Promise<T> },
  draft: ServerDraft | undefined,
  change: {
    readonly segments: SegmentsByName;
    readonly members?: Readonly<Record<string, readonly string[]>> | undefined;
    readonly title: string;
  },
): Promise<string> {
  const path = controlPath(at);
  const members: Record<string, unknown> = { ...draft?.members };
  for (const [name, list] of Object.entries(change.members ?? {}))
    members[name] = await session.send('POST', `${path}/lists`, { members: list });
  const body = {
    segments: change.segments,
    // The server refuses it if somebody changed the list since this page read it.
    replaces: Object.fromEntries(
      Object.keys(change.members ?? {}).map((name) => [
        name,
        newest?.members?.[name]?.hash ?? null,
      ]),
    ),
    // Those of a list that is gone are not accepted.
    members: Object.fromEntries(
      Object.entries(members).filter(([name]) => Object.hasOwn(change.segments, name)),
    ),
  };
  const saved = await (draft
    ? session.send<ServerDraft>('PUT', `${path}/drafts/${encodeURIComponent(draft.id)}`, {
        ...body,
        digest: draft.digest,
        features: draft.content,
        base: draft.base,
      })
    : session.send<ServerDraft>('POST', `${path}/drafts`, {
        ...body,
        title: change.title,
        features: content,
        base: newest?.contentRevision ?? 0,
      }));
  return saved.id;
}

const useDrafts = () => {
  const { client, href } = useScope();
  return useLoad(href('drafts'), () => client.drafts() as Promise<readonly ServerDraft[]>);
};

/** The people somebody typed, one on each line. */
const readLines = (text: string) => [
  ...new Set(
    text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean),
  ),
];

/** Collects ids from a column of a file, or from lines that somebody types. */
function IdsInput({ onChange }: { onChange: (ids: readonly string[]) => void }) {
  const id = useId();
  const [rows, setRows] = useState<readonly (readonly string[])[]>();
  const [column, setColumn] = useState(0);
  const [named, setNamed] = useState(true);
  const [typed, setTyped] = useState('');
  const idsOf = (rows: readonly (readonly string[])[], column: number, named: boolean) => [
    ...new Set(rows.slice(named ? 1 : 0).flatMap((row) => row[column]?.trim() || [])),
  ];
  const pick = (rows: readonly (readonly string[])[], column: number, named: boolean) => {
    setRows(rows);
    setColumn(column);
    setNamed(named);
    onChange(idsOf(rows, column, named));
  };
  const chosen = rows && idsOf(rows, column, named);
  return (
    <>
      <LabelledField
        id={`${id}-file`}
        label="CSV file"
        hint="Your browser reads it. Only the ids of the column you choose are sent."
      >
        <Input
          id={`${id}-file`}
          type="file"
          accept=".csv,.tsv,.txt,text/csv,text/plain"
          onChange={async (event) => {
            const file = event.target.files?.[0];
            if (!file) return;
            const all = readCsv(await file.text());
            setTyped('');
            // A file with one column is often a plain list without a name on top.
            pick(all, 0, (all[0]?.length ?? 0) > 1);
          }}
        />
      </LabelledField>
      {rows && chosen && (
        <>
          <FieldGrid>
            <Choice
              label="Column with the ids"
              value={String(column)}
              onChange={(next) => pick(rows, Number(next), named)}
              options={(rows[0] ?? []).map(
                (cell, i) =>
                  [String(i), (named && cell.trim()) || `Column ${i + 1} (${cell})`] as const,
              )}
            />
            <Choice
              label="First line"
              value={named ? 'names' : 'person'}
              onChange={(next) => pick(rows, column, next === 'names')}
              options={[
                ['names', 'Names of the columns'],
                ['person', 'Already an id'],
              ]}
            />
          </FieldGrid>
          <Muted>
            {chosen.length === 0
              ? 'There are no ids in this column.'
              : `${chosen.length.toLocaleString()} ids, such as ${chosen.slice(0, 3).join(', ')}`}
          </Muted>
        </>
      )}
      <LabelledField id={`${id}-text`} label="Or type ids" hint="One on each line.">
        <Textarea
          id={`${id}-text`}
          rows={3}
          value={typed}
          onChange={(event) => {
            setRows(undefined);
            setTyped(event.target.value);
            onChange(readLines(event.target.value));
          }}
        />
      </LabelledField>
    </>
  );
}

interface SegmentInput {
  name: string;
  description: string;
  kind: string;
  identity: string;
  when: ConditionForm;
}

/** Creates a segment, or edits one, always in a change request. */
function SegmentForm({ name, draft }: { name?: string; draft?: ServerDraft | undefined }) {
  const scope = useScope();
  const { manifest, segments: published, href } = scope;
  const session = useInject(Session);
  const known = useLoadKnown();
  const drafts = useDrafts();
  const [into, setInto] = useState('');
  const [members, setMembers] = useState<readonly string[]>([]);
  const target = draft ?? drafts.value?.find(({ id }) => id === into);
  const segments: SegmentsByName = target ? (target.segments ?? {}) : published;
  const old = name === undefined ? undefined : own(segments, name);
  const model = useForm(() =>
    form({
      structure: group({
        name: text(),
        description: text(),
        kind: text(),
        identity: text(),
        when: condition,
      }),
      initialValue: (): SegmentInput => ({
        name: name ?? '',
        description: old?.description ?? '',
        kind: old && isList(old) ? 'list' : 'rules',
        identity: old && isList(old) ? old.identity : 'subjectId',
        when: conditionForm(old && !isList(old) ? old.if : undefined, manifest.attributes),
      }),
      mode: 'submit',
      schema: reading((input: SegmentInput): { name: string; segment: Segment } => {
        need(input, 'name');
        const id = input.name.trim();
        if (!namePattern.test(id))
          throw new InputError(['name'], 'Use letters, digits, - and _, without spaces.');
        const about = input.description.trim() ? { description: input.description.trim() } : {};
        if (input.kind === 'list')
          return {
            name: id,
            segment: {
              ...about,
              identity: input.identity as ListSegment['identity'],
              // One that says its members itself, as an import can have it, keeps them.
              ...(old && 'members' in old ? { members: old.members } : {}),
            },
          };
        const read = readCondition(input.when, manifest.attributes, ['when']);
        if (!read) throw new InputError(['kind'], 'Add at least one condition.');
        return { name: id, segment: { ...about, if: read } };
      }),
    }),
  );
  const { fields } = model;
  const kind = useSignalValue(fields.kind.value);
  return (
    <KnownValues value={known}>
      <Form
        model={model}
        submit={target ? 'Save in the change request' : 'Save as a change request'}
        save={async (next) => {
          if (name === undefined && Object.hasOwn(segments, next.name))
            throw new InputError([], 'A segment with this name exists.');
          const withMembers = kind === 'list' && name === undefined && members.length > 0;
          const id = await propose(scope, session, target, {
            segments: { ...segments, [next.name]: next.segment },
            members: withMembers ? { [next.name]: members } : undefined,
            title: `${name === undefined ? 'Add' : 'Change'} segment ${next.name}`,
          });
          await navigate(href(`change-requests/${encodeURIComponent(id)}`));
        }}
      >
        {Object.keys(published).length === 0 && (
          <Warn>
            This is the first segment here. Applications with a package from before segments refuse
            the new configuration and keep their old one, so update them first.
          </Warn>
        )}
        {name === undefined && (
          <TextField node={fields.name} label="Name" hint="For example beta-testers." />
        )}
        <TextField node={fields.description} label="Description (optional)" />
        <SelectField
          node={fields.kind}
          label="Who is in it"
          options={[
            ['rules', 'Everybody a condition holds for'],
            ['list', 'A list of ids'],
          ]}
        />
        {kind === 'rules' ? (
          <SegmentNames value={Object.keys(segments).filter((one) => one !== name)}>
            <When node={fields.when} legend="In the segment if" attributes={manifest.attributes} />
          </SegmentNames>
        ) : (
          <>
            <SelectField
              node={fields.identity}
              label="What the ids are"
              hint="As your application passes them."
              options={Object.entries(identityNames)}
            />
            {name === undefined && (
              <Disclosure title="Members now (optional)">
                <FieldGroup>
                  <Muted>You can also add them later, or let another tool do it.</Muted>
                  <IdsInput onChange={setMembers} />
                </FieldGroup>
              </Disclosure>
            )}
          </>
        )}
        {!draft && (drafts.value?.length ?? 0) > 0 && (
          <Choice
            label="Save it in"
            value={into}
            onChange={setInto}
            options={[
              ['', 'A new change request'],
              ...(drafts.value ?? []).map((one) => [one.id, nameOf(one)] as const),
            ]}
          />
        )}
      </Form>
    </KnownValues>
  );
}

/** How many are in a list. */
export const sizeOf = (name: string, segment: Segment, members: Scope['members']) =>
  'members' in segment ? segment.members.length : (own(members, name)?.count ?? 0);

export function Elsewhere() {
  const { project } = useScope();
  return (
    <p className="text-sm">
      All environments of this project share their segments.{' '}
      <RouterLink
        className="underline underline-offset-4"
        href={scopeHref({ project, environment: SHARED }, 'segments')}
      >
        Change shared segments
      </RouterLink>
    </p>
  );
}

const segmentKinds = [
  ['list', 'A list of ids'],
  ['rules', 'By conditions'],
] as const;

export function Segments() {
  const { segments, members, can, href, environment } = useScope();
  const [find, setFind] = useState('');
  const elsewhere = useElsewhere();
  const uses = useUses();
  const all = Object.entries(segments).sort(([a], [b]) => a.localeCompare(b));
  const [chosen, setChosen] = useFilters(['kind', 'used']);
  const shown = all.filter(
    ([name, segment]) =>
      `${name} ${segment.description ?? ''}`.toLowerCase().includes(find.trim().toLowerCase()) &&
      fits(chosen.kind, isList(segment) ? 'list' : 'rules') &&
      fits(chosen.used, ...(uses.get(name) ?? []).map(({ feature }) => feature)),
  );
  const create = can('draft') && !elsewhere && (
    <Create
      label="New segment"
      tone="default"
      compact
      hint="It becomes a change request first. Nothing is published yet."
    >
      <SegmentForm />
    </Create>
  );
  return (
    <>
      <PageHeader
        description="Groups of people with a name, so that several features can use the same group."
        actions={create}
      >
        {environment === SHARED ? 'Shared segments' : `Segments in ${environment}`}
      </PageHeader>
      {elsewhere && <Elsewhere />}
      {all.length === 0 ? (
        <Nothing icon={<UsersRoundIcon />} title="No segments">
          Describe a group by conditions, or bring a list from a file or another tool.
        </Nothing>
      ) : (
        <>
          <Filters
            fields={[
              { key: 'kind', label: 'Kind', icon: <ShapesIcon />, options: segmentKinds },
              {
                key: 'used',
                label: 'Used by',
                icon: <ToggleLeftIcon />,
                options: choices([...uses.values()].flat().map(({ feature }) => feature)),
              },
            ]}
            values={chosen}
            onChange={setChosen}
          >
            <SearchInput
              label="Find a segment"
              className="min-w-48 flex-1"
              value={find}
              onChange={setFind}
            />
          </Filters>
          <Card className="py-0">
            <Table aria-label="Segments">
              <TableHeader>
                <TableRow>
                  <TableHead>Segment</TableHead>
                  <TableHead>Who is in it</TableHead>
                  <TableHead className="max-md:hidden">Used by</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {shown.map(([name, segment]) => (
                  <TableRow key={name}>
                    <TableCell className="min-w-40 whitespace-normal">
                      <RouterLink className={nameLink} href={href(segmentPath(name))}>
                        {name}
                      </RouterLink>
                      <Muted>{segment.description}</Muted>
                    </TableCell>
                    <TableCell className="whitespace-normal">
                      {isList(segment) ? (
                        <Badge variant="secondary">
                          {sayMembers(sizeOf(name, segment, members))}
                        </Badge>
                      ) : (
                        sayCondition(segment.if)
                      )}
                    </TableCell>
                    <TableCell className="text-muted-foreground max-md:hidden">
                      {new Set(
                        (uses.get(name) ?? []).map(
                          ({ feature, segment }) => feature ?? `segment ${segment}`,
                        ),
                      ).size || 'Nothing'}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
          {shown.length === 0 && <Muted>No segment matches.</Muted>}
        </>
      )}
    </>
  );
}

type Change = 'add' | 'remove' | 'replace';
const changes: Readonly<Record<Change, string>> = {
  add: 'Add these',
  remove: 'Remove these',
  replace: 'Replace all members with these',
};

/** Changes the members of a list, at once or in a change request. */
function ChangeMembers({
  name,
  current,
  reviewed,
  done,
}: {
  name: string;
  current: readonly string[];
  /** Whether that needs a change request. */
  reviewed: boolean;
  done: () => Promise<void>;
}) {
  const scope = useScope();
  const session = useInject(Session);
  const [change, setChange] = useState<Change>('add');
  const [ids, setIds] = useState<readonly string[]>([]);
  const [version, setVersion] = useState(0);
  const [said, setSaid] = useState('');
  const { busy, error, run } = useAction();
  const [before, given] = [new Set(current), new Set(ids)];
  const after =
    change === 'replace'
      ? given
      : change === 'add'
        ? new Set([...current, ...ids])
        : new Set(current.filter((id) => !given.has(id)));
  const added = [...after].filter((id) => !before.has(id)).length;
  const removed = current.filter((id) => !after.has(id)).length;
  // An empty input is more likely a mistake than the wish to remove everybody.
  const ready = ids.length > 0 && added + removed > 0 && after.size <= most;
  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    void run(async () => {
      if (reviewed) {
        const id = await propose(scope, session, undefined, {
          segments: scope.segments,
          members: { [name]: [...after] },
          title: `Change the members of ${name}`,
        });
        return navigate(scope.href(`change-requests/${encodeURIComponent(id)}`));
      }
      const path = `${controlPath(scope.at)}/${segmentPath(name)}/members`;
      const answer = await session.send<Record<'count' | 'added' | 'removed', number>>(
        'POST',
        path,
        { [change]: ids },
      );
      setSaid(
        `Done. ${sayMembers(answer.count)} now, ${answer.added} added and ${answer.removed} removed.`,
      );
      setIds([]);
      setVersion(version + 1);
      await done();
    });
  };
  return (
    <Section
      title="Change members"
      hint={
        reviewed
          ? 'This becomes a change request first.'
          : 'This works at once, without a review. The audit log has the numbers, and no ids.'
      }
    >
      <form onSubmit={submit}>
        <FieldGroup>
          <IdsInput key={version} onChange={setIds} />
          <Choice
            label="What to do"
            value={change}
            onChange={(next) => setChange(next as Change)}
            options={Object.entries(changes)}
          />
          {ids.length > 0 && (
            <p className="text-sm">
              {added.toLocaleString()} new, {removed.toLocaleString()} removed,{' '}
              {sayMembers(after.size)} after that.
              {after.size > most && ` A list has at most ${most.toLocaleString()}.`}
            </p>
          )}
          <Problem error={error} />
          <Actions>
            <Button type="submit" disabled={busy || !ready}>
              {reviewed ? 'Save as a change request' : 'Change members'}
            </Button>
          </Actions>
          <p role="status" className="text-sm text-muted-foreground empty:hidden">
            {said}
          </p>
        </FieldGroup>
      </form>
    </Section>
  );
}

function MemberList({ name, ids }: { name: string; ids: readonly string[] }) {
  return (
    <Section
      title={sayMembers(ids.length)}
      actions={
        ids.length > 0 && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => download(`${name}.txt`, `${ids.join('\n')}\n`, 'text/plain')}
          >
            <DownloadIcon />
            Download
          </Button>
        )
      }
    >
      {ids.length === 0 ? (
        <Muted>Nobody yet, so conditions with this segment do not hold for anybody.</Muted>
      ) : (
        <Ids label="Members" ids={ids} />
      )}
    </Section>
  );
}

/** Tools that can send members, by the end of the address. */
export const tools = [
  ['amplitude', 'Amplitude', 'Cohort webhook. Send the key in the header Authorization: Bearer.'],
  ['mixpanel', 'Mixpanel', 'Cohort webhook. Any user name, and the key as the password.'],
  [
    'segment',
    'Twilio Segment',
    'Audience webhook. Send the key in the header Authorization: Bearer.',
  ],
  ['members', 'Anything else', 'Send add, remove or replace, each a list of ids, as JSON.'],
] as const;

function Sync({ name }: { name: string }) {
  const { at } = useScope();
  const admin = useSignalValue(useInject(Session).user)?.admin;
  const address = `${location.origin}/api${controlPath(at)}/${segmentPath(name)}`;
  return (
    <Disclosure title="Keep it up to date from another tool">
      <div className="flex flex-col gap-4 text-sm">
        <p>
          The tool needs an API key with the role Segment sync, which can do nothing else.{' '}
          {admin ? <RouterLink href="/keys">API keys</RouterLink> : 'An administrator creates it.'}
        </p>
        {tools.map(([path, label, hint]) => (
          <div key={path} className="flex flex-col gap-1">
            <CopyField label={label} text={`${address}/${path}`} />
            <Muted>{hint}</Muted>
          </div>
        ))}
      </div>
    </Disclosure>
  );
}

function Members({ name }: { name: string }) {
  const { at, can, reload, project, environment } = useScope();
  const session = useInject(Session);
  const elsewhere = useElsewhere();
  const overview = useSignalValue(useInject(Projects).value);
  const known = overview?.projects.find((one) => one.name === project);
  const place =
    environment === SHARED
      ? known?.sharedSegments
      : known?.environments.find((one) => one.name === environment);
  const path = `${controlPath(at)}/${segmentPath(name)}/members`;
  const loaded = useLoad(path, () => session.send<{ members: readonly string[] }>('GET', path));
  const done = async () => {
    await Promise.all([reload(), loaded.reload()]);
  };
  const reviewed = Boolean(place?.reviewedMembers) || !can('sync');
  return (
    <Show loaded={loaded}>
      {({ members }) => (
        <>
          <MemberList name={name} ids={members} />
          {!elsewhere && (reviewed ? can('draft') : true) && (
            <ChangeMembers name={name} current={members} reviewed={reviewed} done={done} />
          )}
          {!elsewhere && !place?.reviewedMembers && <Sync name={name} />}
        </>
      )}
    </Show>
  );
}

function Uses({ list }: { list: readonly Use[] }) {
  const { project } = useScope();
  return (
    <Section title="Used by" flush>
      {list.length === 0 && (
        <Muted className="p-4">Nothing yet. Choose it in a condition of a feature.</Muted>
      )}
      <List className="empty:hidden" aria-label="Used by">
        {list.map(({ environment, feature, segment = '' }) => (
          <ListItem key={`${environment} ${feature} ${segment}`} className="gap-0.5 text-sm">
            <RouterLink
              className={nameLink}
              href={scopeHref(
                { project, environment },
                feature === undefined
                  ? segmentPath(segment)
                  : `features/${encodeURIComponent(feature)}`,
              )}
            >
              {feature ?? `Segment ${segment}`}
            </RouterLink>
            <Muted>{placeName(environment)}</Muted>
          </ListItem>
        ))}
      </List>
    </Section>
  );
}

export function SegmentPage() {
  const scope = useScope();
  const { segments, members, can, href, project } = scope;
  const session = useInject(Session);
  const { match } = useRoute();
  const name = match.params.segment ?? '';
  const draftId = match.queryParamMap.get('draft') ?? undefined;
  const drafts = useDrafts();
  const elsewhere = useElsewhere();
  const uses = useUses().get(name) ?? [];
  const draft = drafts.value?.find(({ id }) => id === draftId);
  const segment = own(segments, name);
  const edited = draft ? own<Segment>(draft.segments ?? {}, name) : segment;
  if (draftId !== undefined && !drafts.value) return <Problem error={drafts.error} />;
  if (!segment && !edited)
    return <PageHeader description="This segment does not exist.">{name}</PageHeader>;
  const facts: (readonly [string, ReactNode])[] = segment
    ? isList(segment)
      ? [
          ['Kind', 'A list of ids'],
          ['Ids', identityNames[segment.identity]],
          ['Members', sizeOf(name, segment, members).toLocaleString()],
        ]
      : [
          ['Kind', 'By conditions'],
          ['In it if', sayCondition(segment.if)],
        ]
    : [['State', 'Not published yet']];
  return (
    <>
      <PageHeader
        description={(segment ?? edited)?.description}
        actions={
          segment &&
          !elsewhere &&
          can('draft') && (
            <Ask
              label="Remove"
              title={`Remove the segment ${name}`}
              reason={null}
              tone="destructive"
              act={async () => {
                if (uses.length)
                  throw new InputError([], 'It is still used. Change what uses it first.');
                const { [name]: _, ...rest } = segments;
                const id = await propose(scope, session, undefined, {
                  segments: rest,
                  title: `Remove segment ${name}`,
                });
                await navigate(href(`change-requests/${encodeURIComponent(id)}`));
              }}
            >
              <p>
                {uses.length
                  ? 'Rules still use this segment, so it cannot be removed yet.'
                  : 'This makes a change request. The segment is gone when that is published.'}
              </p>
            </Ask>
          )
        }
      >
        {name}
      </PageHeader>
      {elsewhere && <Elsewhere />}
      <Card>
        <CardContent>
          <Facts facts={facts} />
        </CardContent>
      </Card>
      {segment && isList(segment) && !draft && <Members key={name} name={name} />}
      <Uses list={uses} />
      {edited && !elsewhere && can('draft') && (
        <Section
          title={draft ? `Edit it in ${nameOf(draft)}` : 'Edit'}
          hint="A change becomes a change request first. Nothing is published yet."
        >
          <SegmentForm key={draft?.digest ?? 'new'} name={name} draft={draft} />
        </Section>
      )}
      {!segment && (
        <RouterLink
          className={`${buttonVariants({ variant: 'outline' })} w-fit`}
          href={projectHref(project)}
        >
          Overview of {project}
        </RouterLink>
      )}
    </>
  );
}
