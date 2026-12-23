import { diffPolicies } from '@joinbud/gate/analysis';
import type { AuditEntry, Revision } from '@joinbud/gate-server/control';
import { Badge } from '@joinbud/ui/badge';
import { Button } from '@joinbud/ui/button';
import { Card, CardContent } from '@joinbud/ui/card';
import { Disclosure, List, ListItem, Muted, PageHeader, Section } from '@joinbud/ui/page';
import { Progress } from '@joinbud/ui/progress';
import { RefreshCwIcon, ShieldCheckIcon } from 'lucide-react';
import { useState } from 'react';
import { useLoad } from './api.ts';
import { Changes } from './drafts.tsx';
import { Ask, Problem, Show, useAction } from './kit.tsx';
import { time } from './policy.ts';
import { useScope } from './scope.tsx';
import { sayAction } from './words.ts';

/** Loads older pages on demand. */
function useOlder<T>(more: (last: T) => Promise<readonly T[]>) {
  const [older, setOlder] = useState<readonly T[]>([]);
  const [done, setDone] = useState(false);
  const { busy, error, run } = useAction();
  const button = (last: T | undefined, first: number) => (
    <>
      <Problem error={error} />
      {last !== undefined && !done && first >= 100 && (
        <Button
          variant="outline"
          className="self-start"
          disabled={busy}
          onClick={() =>
            run(async () => {
              const page = await more(last);
              setDone(page.length < 100);
              setOlder([...older, ...page]);
            })
          }
        >
          Show older
        </Button>
      )}
    </>
  );
  return { older, button };
}

function Applications() {
  const { client, href } = useScope();
  const loaded = useLoad(href('propagation'), () => client.propagation());
  return (
    <Section
      title="Applications"
      actions={
        <Button variant="outline" size="sm" onClick={() => void loaded.reload()}>
          <RefreshCwIcon />
          Refresh
        </Button>
      }
    >
      <Show loaded={loaded}>
        {({ clients, current, revision, states }) => (
          <>
            {clients === 0 ? (
              <Muted>
                No application reported lately. Applications only appear here if they send reports.
              </Muted>
            ) : (
              <>
                <p className="text-sm">
                  {current} of {clients} have revision {revision}.
                </p>
                <Progress
                  aria-label="Applications with the newest revision"
                  max={clients}
                  value={current}
                />
                <Muted>
                  {Object.entries(states)
                    .map(([state, count]) => `${count} ${state}`)
                    .join(', ')}
                </Muted>
              </>
            )}
          </>
        )}
      </Show>
    </Section>
  );
}

function sayKills(revision: Revision, before: Revision | undefined): string[] {
  const [now, old] = [Object.keys(revision.kills), Object.keys(before?.kills ?? {})];
  return [
    ...now.filter((key) => !old.includes(key)).map((key) => `${key} was switched off.`),
    ...old
      .filter((key) => !now.includes(key))
      .map((key) => `The kill switch for ${key} was lifted.`),
  ];
}

export function History() {
  const { client, href, can, newest, reload, tenant, environment } = useScope();
  const loaded = useLoad(`${href('history')} ${newest?.revision}`, () => client.revisions());
  const { older, button } = useOlder<Revision>(({ revision }) => client.revisions(revision));
  return (
    <>
      <PageHeader>History of {tenant ?? environment}</PageHeader>
      <Applications />
      <Section title="Revisions">
        <Show loaded={loaded}>
          {(first) => {
            const list = [...first, ...older];
            return (
              <>
                {list.length === 0 && <Muted>Nothing was published yet.</Muted>}
                <List ordered aria-label="Revisions">
                  {list.map((revision, i) => {
                    const before = list[i + 1];
                    const complete = before !== undefined || revision.revision === 1;
                    return (
                      <ListItem key={revision.revision}>
                        <h3 className="flex flex-wrap items-center gap-2 text-sm font-medium">
                          Revision {revision.revision}
                          {i === 0 && <Badge>in effect</Badge>}
                        </h3>
                        {revision.config.issuedAtMs !== undefined && (
                          <Muted>{time(revision.config.issuedAtMs)}</Muted>
                        )}
                        {sayKills(revision, before).map((line) => (
                          <p key={line} className="text-sm">
                            {line}
                          </p>
                        ))}
                        {complete && (
                          <Disclosure title="Changes">
                            <Changes
                              changes={diffPolicies(before?.content ?? {}, revision.content)}
                            />
                          </Disclosure>
                        )}
                        {i > 0 && can('rollback') && (
                          <Ask
                            label={`Roll back to ${revision.revision}`}
                            title={`Roll back to revision ${revision.revision}`}
                            tone="outline"
                            act={async (reason) => {
                              await client.rollback(
                                revision.revision,
                                newest?.revision ?? 0,
                                reason,
                              );
                              await reload();
                            }}
                          >
                            <p>
                              The rules of this revision apply again, as a new revision. Kill
                              switches stay as they are.
                            </p>
                            <Changes
                              changes={diffPolicies(newest?.content ?? {}, revision.content)}
                            />
                          </Ask>
                        )}
                      </ListItem>
                    );
                  })}
                </List>
                {button(list.at(-1), first.length)}
              </>
            );
          }}
        </Show>
      </Section>
    </>
  );
}

const sayEntry = (entry: AuditEntry) =>
  [
    sayAction(entry.action),
    entry.feature,
    entry.draftId?.slice(0, 8),
    entry.rollbackOf && `to revision ${entry.rollbackOf}`,
  ]
    .filter(Boolean)
    .join(' ');

export function Audit() {
  const { client, href, can, newest } = useScope();
  const allowed = can('audit');
  const loaded = useLoad(`${href('audit')} ${newest?.revision}`, async () =>
    allowed ? [...(await client.audit())].reverse() : [],
  );
  // The interface reads forward, so a page of older entries starts 100 before the last one shown.
  const { older, button } = useOlder<AuditEntry>(async ({ seq }) => {
    const page = await client.audit(Math.max(0, seq - 101));
    return page.filter((entry) => entry.seq < seq).reverse();
  });
  const [result, setResult] = useState<string>();
  const { busy, error, run } = useAction();
  const verify = () =>
    run(async () => {
      const check = await client.verifyAudit();
      setResult(
        check.ok
          ? `All ${check.length} entries are intact. Hash of the last one: ${check.hash}`
          : `The log was changed. Entry ${check.seq} is missing or does not match.`,
      );
    });
  return (
    <>
      <PageHeader
        actions={
          allowed && (
            <Button variant="outline" disabled={busy} onClick={verify}>
              <ShieldCheckIcon />
              Verify the log
            </Button>
          )
        }
      >
        Audit log
      </PageHeader>
      {!allowed && <p>You do not have permission to read the audit log.</p>}
      <Problem error={error} />
      <p role="status" className="font-mono text-xs empty:hidden">
        {result}
      </p>
      <Show loaded={loaded}>
        {(first) => (
          <>
            <Card>
              <CardContent>
                <List ordered aria-label="Audit log">
                  {[...first, ...older].map((entry) => (
                    <ListItem key={entry.seq} className="gap-0.5 text-sm">
                      <p>
                        <strong>{entry.actor}</strong> {sayEntry(entry)}
                        {entry.revision && `, revision ${entry.revision}`}
                        {entry.outcome === 'failed' && (
                          <span className="text-destructive"> It failed.</span>
                        )}
                      </p>
                      {entry.reason && <p>{entry.reason}</p>}
                      <Muted>
                        {entry.seq}.{' '}
                        <time dateTime={new Date(entry.atMs).toISOString()}>
                          {time(entry.atMs)}
                        </time>
                      </Muted>
                    </ListItem>
                  ))}
                </List>
              </CardContent>
            </Card>
            {button(older.at(-1) ?? first.at(-1), first.length)}
          </>
        )}
      </Show>
    </>
  );
}
