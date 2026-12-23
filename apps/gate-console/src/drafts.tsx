import type { EvaluationContext } from '@joinbud/gate';
import { type DecisionChange, diffPolicies, type PolicyChange } from '@joinbud/gate/analysis';
import type { Draft } from '@joinbud/gate-server/control';
import { useInject, useSignalValue } from '@joinbud/react';
import { RouterLink, useRoute } from '@joinbud/react/router';
import { Badge } from '@joinbud/ui/badge';
import { Button, buttonVariants } from '@joinbud/ui/button';
import { Card } from '@joinbud/ui/card';
import { Choice, LabelledField } from '@joinbud/ui/form-fields';
import { Input } from '@joinbud/ui/input';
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
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@joinbud/ui/table';
import { CircleCheckIcon, FilePenIcon } from 'lucide-react';
import { type SubmitEvent, useState } from 'react';
import { Session, useLoad } from './api.ts';
import {
  Ask,
  Difference,
  Issues,
  Nothing,
  nameLink,
  Problem,
  Show,
  useAction,
  Warn,
} from './kit.tsx';
import { navigate } from './navigate.ts';
import { attributeNames, describe, readTime, say, time } from './policy.ts';
import { type Scope, useScope } from './scope.tsx';

const effects = {
  reassigns: 'assigns everyone anew, so people can lose or gain the value',
  moves: 'gives some people another value',
  shrinks: 'takes the value away from some people',
};

const exact = (policy: PolicyChange['before']) =>
  policy ? [JSON.stringify(policy, null, 2)] : ['Nothing'];

/** What changes for each feature, in sentences. */
export function Changes({ changes }: { changes: readonly PolicyChange[] }) {
  const { href } = useScope();
  if (!changes.length) return <Muted>No rules change.</Muted>;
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

const outdated = (draft: Draft, { newest }: Scope) => draft.base !== (newest?.contentRevision ?? 0);

function state(draft: Draft, scope: Scope): string {
  if (outdated(draft, scope)) return 'Out of date';
  if (draft.schedule) return `Planned for ${time(draft.schedule.atMs)}`;
  if (draft.approvals.length >= scope.approvals) return 'Ready to publish';
  return `${draft.approvals.length} of ${scope.approvals} approvals`;
}

export function Drafts() {
  const scope = useScope();
  const { client, href, content } = scope;
  const drafts = useLoad(href('drafts'), () => client.drafts());
  return (
    <>
      <PageHeader>Drafts</PageHeader>
      <Show loaded={drafts}>
        {(list) =>
          list.length === 0 ? (
            <Nothing icon={<FilePenIcon />} title="No open drafts">
              <p>Change the rules of a feature to start one.</p>
              <RouterLink href={href('')}>Features</RouterLink>
            </Nothing>
          ) : (
            <Card className="py-0">
              <Table aria-label="Drafts">
                <TableHeader>
                  <TableRow>
                    <TableHead>Draft</TableHead>
                    <TableHead className="max-md:hidden">Authors</TableHead>
                    <TableHead>State</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {list.map((draft) => (
                    <TableRow key={draft.id}>
                      <TableCell className="whitespace-normal">
                        <RouterLink
                          className={nameLink}
                          href={href(`drafts/${encodeURIComponent(draft.id)}`)}
                        >
                          Draft {draft.id.slice(0, 8)}
                        </RouterLink>
                        <Muted>
                          {outdated(draft, scope)
                            ? 'Something was published since it was made.'
                            : diffPolicies(content, draft.content)
                                .map(({ feature }) => feature)
                                .join(', ') || 'No changes'}
                        </Muted>
                      </TableCell>
                      <TableCell className="whitespace-normal text-muted-foreground max-md:hidden">
                        {draft.authors.join(', ')}
                      </TableCell>
                      <TableCell>
                        <Badge variant={outdated(draft, scope) ? 'destructive' : 'secondary'}>
                          {state(draft, scope)}
                        </Badge>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>
          )
        }
      </Show>
    </>
  );
}

const reasonText = (reason: string) => reason.replaceAll('-', ' ');

function Simulation({ draft }: { draft: Draft }) {
  const { client, manifest, tenant, environment } = useScope();
  const [changes, setChanges] = useState<readonly DecisionChange[]>();
  const { busy, error, run } = useAction();
  const custom = Object.entries(manifest.attributes);
  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const read = (name: string) => String(data.get(name) ?? '').trim();
    const list = (text: string) => text.split(',').flatMap((part) => part.trim() || []);
    const attributes = custom.flatMap(([name, type]) => {
      const text = read(`attribute.${name}`);
      if (!text) return [];
      const value =
        type === 'number'
          ? Number(text)
          : type === 'boolean'
            ? text === 'true'
            : type === 'string[]'
              ? list(text)
              : text;
      return [[name, value] as const];
    });
    const context: EvaluationContext = {
      environment,
      nowMs: Date.now(),
      attributes: Object.fromEntries(attributes),
      ...(read('capabilities') ? { capabilities: list(read('capabilities')) } : {}),
      ...Object.fromEntries(
        ['subjectId', 'anonymousId', 'tenantId', 'channel'].flatMap((name) =>
          read(name) ? [[name, read(name)]] : [],
        ),
      ),
    };
    void run(async () => setChanges(await client.simulate(draft.id, [context])));
  };
  const input = (name: string, label: string, hint?: string) => (
    <LabelledField key={name} id={`simulate-${name}`} label={label} hint={hint}>
      <Input id={`simulate-${name}`} name={name} />
    </LabelledField>
  );
  return (
    <Section
      title="Try it"
      hint="Describe somebody, and see which of their features this draft would change. Nothing is stored."
    >
      <form onSubmit={submit} className="flex flex-col items-start gap-4">
        <FieldGrid className="w-full">
          {input('subjectId', 'User')}
          {tenant === undefined && input('tenantId', 'Tenant')}
          {custom.map(([name, type]) =>
            type === 'boolean' ? (
              <Choice
                key={name}
                label={name}
                name={`attribute.${name}`}
                defaultValue=""
                options={[
                  ['', 'unknown'],
                  ['true', 'yes'],
                  ['false', 'no'],
                ]}
              />
            ) : (
              input(
                `attribute.${name}`,
                name,
                type === 'string[]' ? 'Values, separated by commas' : undefined,
              )
            ),
          )}
        </FieldGrid>
        <Disclosure title="More about them">
          <FieldGrid className="w-full">
            {input('anonymousId', 'Visitor')}
            {input('channel', 'Channel')}
            {input('capabilities', 'Capabilities', 'Values, separated by commas')}
          </FieldGrid>
        </Disclosure>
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
                    <TableHead scope="col">With this draft</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {changes.map(({ feature, before, after }) => (
                    <TableRow key={feature}>
                      <TableHead scope="row">{feature}</TableHead>
                      {[before, after].map((decision, i) => (
                        <TableCell key={i === 0 ? 'before' : 'after'}>
                          {attributeNames[String(decision.value)] ?? say(decision.value)}{' '}
                          <span className="text-muted-foreground">
                            ({reasonText(decision.reason)})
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

function Review({ draft, reload }: { draft: Draft; reload: () => Promise<void> }) {
  const scope = useScope();
  const { client, can, href, approvals, newest, environment, tenant } = scope;
  const me = useSignalValue(useInject(Session).user)?.name ?? '';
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
      const base = draft.base ? (await client.revision(draft.base)).content : {};
      const mine = diffPolicies(base, draft.content);
      const theirs = new Set(diffPolicies(base, scope.content).map(({ feature }) => feature));
      const next = { ...scope.content };
      for (const { feature, after } of mine) {
        if (after) next[feature] = after;
        else delete next[feature];
      }
      await client.updateDraft(id, digest, next, newest?.contentRevision ?? 0);
      setClash(mine.map(({ feature }) => feature).filter((feature) => theirs.has(feature)));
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
          Somebody else changed {clash.join(', ')} too. This draft replaces those changes, so check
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
            Something was published since this draft was made. Bring it up to date before anything
            else. That keeps what the draft changes and takes everything else from what is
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
            ? 'You wrote part of this draft, so somebody else has to approve it.'
            : ''}
          {draft.schedule &&
            ` ${draft.schedule.by} planned it for ${time(draft.schedule.atMs)}: ${draft.schedule.reason}`}
        </p>
      )}
      <Actions>
        {!old && can('approve') && !wrote && !approved && (
          <Ask
            label="Approve"
            title="Approve this draft"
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
              title={`Publish to ${tenant ?? environment}`}
              tone="default"
              act={(reason) =>
                acting(async () => {
                  await client.publish(id, newest?.revision ?? 0, reason, digest);
                  await scope.reload();
                  await navigate(href('history'));
                })
              }
            >
              <p>Applications get the new rules as soon as they ask for them.</p>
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
                <p>The draft stays open.</p>
              </Ask>
            ) : (
              <Ask
                label="Publish later"
                title="Publish later"
                extra={
                  <LabelledField id="at" label="When">
                    <Input id="at" name="at" type="datetime-local" required />
                  </LabelledField>
                }
                act={(reason, data) =>
                  acting(async () => {
                    const at = readTime(String(data.get('at')), []);
                    await client.schedule(id, at, reason, digest);
                    await reload();
                  })
                }
              >
                <p>If something else is published before, this draft stays open.</p>
              </Ask>
            )}
          </>
        )}
        {can('draft') && (
          <Ask
            label="Archive"
            title="Archive this draft"
            reason={null}
            tone="destructive"
            act={() =>
              acting(async () => {
                await client.archiveDraft(id);
                await navigate(href('drafts'));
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

export function DraftPage() {
  const { client, content, href, can } = useScope();
  const id = useRoute().match.params.draft ?? '';
  const loaded = useLoad(href(`drafts/${id}`), async () => {
    const [draft, { issues }] = await Promise.all([client.draft(id), client.validate(id)]);
    return { draft, issues };
  });
  return (
    <>
      <PageHeader>Draft {id.slice(0, 8)}</PageHeader>
      <Show loaded={loaded}>
        {({ draft, issues }) => {
          // From the content whose digest is approved, not from another answer of the server.
          const changes = diffPolicies(content, draft.content);
          return (
            <>
              <Muted>
                By {draft.authors.join(', ')}. {draft.status === 'published' && 'It was published.'}
                {draft.status === 'archived' && 'It was archived.'}
              </Muted>
              {issues.length > 0 && (
                <Warn>
                  <p>These rules do not fit the definitions, so they cannot be published.</p>
                  <Issues issues={issues} />
                </Warn>
              )}
              {draft.status === 'open' && (
                <>
                  <Section title="Changes">
                    <Changes changes={changes} />
                    {can('draft') && (
                      <ul className="flex flex-wrap gap-2" aria-label="Edit in this draft">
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
                      </ul>
                    )}
                  </Section>
                  <Review draft={draft} reload={loaded.reload} />
                  {can('simulate') && <Simulation draft={draft} />}
                </>
              )}
            </>
          );
        }}
      </Show>
    </>
  );
}
