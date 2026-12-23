// Members of lists, and what changes about segments, for the pages that show either.
import type { SegmentMap } from '@joinbud/gate';
import { diffSegments } from '@joinbud/gate/analysis';
import { useInject } from '@joinbud/react';
import { RouterLink } from '@joinbud/react/router';
import { Badge } from '@joinbud/ui/badge';
import { Button } from '@joinbud/ui/button';
import { SearchInput } from '@joinbud/ui/form-fields';
import { List, ListItem, Muted } from '@joinbud/ui/page';
import { useState } from 'react';
import { controlPath, Session } from './api.ts';
import { Difference, Problem, useAction } from './kit.tsx';
import { describeSegment, own, type Segments } from './policy.ts';
import type { Repeats } from './repeats.ts';
import { scopeHref, useScope } from './scope.tsx';
import type { Members } from './trial.ts';
import { SHARED } from './words.ts';

export const segmentPath = (name: string) => `segments/${encodeURIComponent(name)}`;
export const sayMembers = (count: number) =>
  `${count.toLocaleString()} ${count === 1 ? 'member' : 'members'}`;

const inline = (segment: Segments[string] | undefined): readonly string[] =>
  segment && 'members' in segment ? segment.members : [];

const shownIds = 100;

/** Some of the ids, and a way to find the others. */
export function Ids({ label, ids }: { label: string; ids: readonly string[] }) {
  const [find, setFind] = useState('');
  const found = ids.filter((id) => id.toLowerCase().includes(find.trim().toLowerCase()));
  return (
    <>
      <SearchInput label="Find an id" value={find} onChange={setFind} />
      <ul aria-label={label} className="flex flex-wrap gap-1.5">
        {found.slice(0, shownIds).map((id) => (
          <li key={id} className="max-w-full">
            <Badge variant="outline" className="max-w-full">
              <span className="truncate">{id}</span>
            </Badge>
          </li>
        ))}
      </ul>
      {found.length > shownIds && (
        <Muted>
          The first {shownIds} of {found.length.toLocaleString()}.
        </Muted>
      )}
      {found.length === 0 && <Muted>Nobody matches.</Muted>}
    </>
  );
}

/** What a revision or a change request says about segments. */
export interface SegmentState {
  readonly segments?: Segments | undefined;
  readonly members?: Members | undefined;
  /** Revision of the shared segments. */
  readonly shared?: number | undefined;
  readonly repeats?: Repeats | undefined;
}
export interface MemberChange {
  readonly segment: string;
  readonly count: number;
  readonly added: number;
  readonly removed: number;
}

const differences = (before: SegmentState, after: SegmentState) => ({
  // Neither has members, which the types of the engine expect.
  segments: diffSegments(
    (before.segments ?? {}) as SegmentMap,
    (after.segments ?? {}) as SegmentMap,
  ),
  members: Object.entries(after.members ?? {}).filter(
    ([name, { hash }]) => own(before.members ?? {}, name)?.hash !== hash,
  ),
  shared: after.shared !== undefined && after.shared !== before.shared ? after.shared : undefined,
});
export const segmentsDiffer = (before: SegmentState, after: SegmentState) => {
  const { segments, members, shared } = differences(before, after);
  return segments.length + members.length > 0 || shared !== undefined;
};

/** The members that a list would have. */
function Proposed({ name, draft }: { name: string; draft: string }) {
  const { at } = useScope();
  const session = useInject(Session);
  const [ids, setIds] = useState<readonly string[]>();
  const { busy, error, run } = useAction();
  if (ids) return <Ids label={`Members of ${name}`} ids={ids} />;
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        className="self-start"
        disabled={busy}
        onClick={() =>
          run(async () => {
            const path = `${controlPath(at)}/drafts/${encodeURIComponent(draft)}/members/${encodeURIComponent(name)}`;
            setIds((await session.send<{ members: string[] }>('GET', path)).members);
          })
        }
      >
        Show the members of {name}
      </Button>
      <Problem error={error} />
    </>
  );
}

/** What changes for each segment. `counts` are known for a change request. */
export function SegmentChanges({
  before,
  after,
  counts,
  draft,
}: {
  before: SegmentState;
  after: SegmentState;
  counts?: readonly MemberChange[] | undefined;
  /** Identifier of an open one, whose members can be read. */
  draft?: string | undefined;
}) {
  const { href, project } = useScope();
  const { segments, members, shared } = differences(before, after);
  const names = [
    ...new Set([...segments.map(({ segment }) => segment), ...members.map(([name]) => name)]),
  ];
  return (
    <>
      {shared !== undefined && (
        <p className="text-sm">
          Got the{' '}
          <RouterLink
            className="underline underline-offset-4"
            href={scopeHref({ project, environment: SHARED }, 'history')}
          >
            shared segments
          </RouterLink>{' '}
          of revision {shared}.
        </p>
      )}
      {names.length > 0 && (
        <List aria-label="Segments that change">
          {names.map((name) => {
            const change = segments.find(({ segment }) => segment === name);
            const list = own(after.members ?? {}, name);
            const old = own(before.members ?? {}, name);
            const [had, has] = [before, after].map(({ segments }) =>
              inline(own(segments ?? {}, name)),
            );
            const [gone, more] = [new Set(had), new Set(has)];
            const added = has.filter((id) => !gone.has(id));
            const removed = had.filter((id) => !more.has(id));
            const count = counts?.find(({ segment }) => segment === name);
            return (
              <ListItem key={name}>
                <h3 className="text-sm font-medium">
                  <RouterLink
                    className="underline-offset-4 hover:underline"
                    href={href(segmentPath(name))}
                  >
                    Segment {name}
                  </RouterLink>
                </h3>
                {change && (
                  <Difference
                    before={describeSegment(own(before.segments ?? {}, name))}
                    after={describeSegment(own(after.segments ?? {}, name))}
                  />
                )}
                {added.length > 0 && (
                  <>
                    <p className="text-sm">{added.length.toLocaleString()} ids added.</p>
                    <Ids label={`Added to ${name}`} ids={added} />
                  </>
                )}
                {removed.length > 0 && (
                  <>
                    <p className="text-sm">{removed.length.toLocaleString()} ids removed.</p>
                    <Ids label={`Removed from ${name}`} ids={removed} />
                  </>
                )}
                {list && list.hash !== old?.hash && (
                  <p className="text-sm">
                    {sayMembers(list.count)}, before {(old?.count ?? 0).toLocaleString()}.
                    {count &&
                      ` ${count.added.toLocaleString()} added and ${count.removed.toLocaleString()} removed.`}
                  </p>
                )}
                {draft !== undefined && list && <Proposed name={name} draft={draft} />}
              </ListItem>
            );
          })}
        </List>
      )}
    </>
  );
}
