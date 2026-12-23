import { diffPolicies } from '@joinbud/gate/analysis';
import type { Revision } from '@joinbud/gate-server/control';
import { Badge } from '@joinbud/ui/badge';
import { Button } from '@joinbud/ui/button';
import { Disclosure, List, ListItem, Muted, PageHeader, Section } from '@joinbud/ui/page';
import { Progress } from '@joinbud/ui/progress';
import { RefreshCwIcon } from 'lucide-react';
import { useLoad } from './api.ts';
import { AllChanges } from './drafts.tsx';
import { Ask, Show, useOlder } from './kit.tsx';
import { time } from './policy.ts';
import { type Published, useScope } from './scope.tsx';
import { placeName, SHARED } from './words.ts';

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
  const loaded = useLoad(
    `${href('history')} ${newest?.revision}`,
    () => client.revisions() as Promise<readonly Published[]>,
  );
  const { older, button } = useOlder<Published>(({ revision }) => client.revisions(revision));
  return (
    <>
      <PageHeader>History of {tenant ?? placeName(environment)}</PageHeader>
      {environment !== SHARED && <Applications />}
      <Section title="Revisions" flush>
        <Show loaded={loaded}>
          {(first) => {
            const list = [...first, ...older];
            return (
              <>
                {list.length === 0 && <Muted className="p-4">Nothing was published yet.</Muted>}
                <List ordered aria-label="Revisions">
                  {list.map((revision, i) => {
                    const before = list[i + 1];
                    const complete = before !== undefined || revision.revision === 1;
                    return (
                      <ListItem key={revision.revision}>
                        <h3 className="flex flex-wrap items-center gap-2 text-sm font-medium">
                          Revision {revision.revision}
                          {i === 0 && <Badge variant="info">in effect</Badge>}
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
                            <AllChanges
                              changes={diffPolicies(before?.content ?? {}, revision.content)}
                              before={before ?? {}}
                              after={revision}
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
                              switches and members of lists stay as they are.
                            </p>
                            <AllChanges
                              changes={diffPolicies(newest?.content ?? {}, revision.content)}
                              before={{ segments: newest?.segments }}
                              after={{ segments: revision.segments }}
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
