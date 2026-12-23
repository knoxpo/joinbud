import { diffPolicies } from '@joinbud/gate/analysis';
import type { AuditEntry, Revision } from '@joinbud/gate-server/control';
import { useState } from 'react';
import { useLoad } from './api.ts';
import { Changes } from './drafts.tsx';
import { Ask, Problem, Section, Show, Title, useAction } from './kit.tsx';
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
        <button
          type="button"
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
        </button>
      )}
    </>
  );
  return { older, button };
}

function Applications() {
  const { client, href } = useScope();
  const loaded = useLoad(href('propagation'), () => client.propagation());
  return (
    <Section title="Applications">
      <Show loaded={loaded}>
        {({ clients, current, revision, states }) => (
          <>
            {clients === 0 ? (
              <p className="quiet">
                No application reported lately. Applications only appear here if they send reports.
              </p>
            ) : (
              <>
                <p>
                  {current} of {clients} have revision {revision}.
                </p>
                <meter
                  aria-label="Applications with the newest revision"
                  min={0}
                  max={clients}
                  value={current}
                />
                <p className="hint">
                  {Object.entries(states)
                    .map(([state, count]) => `${count} ${state}`)
                    .join(', ')}
                </p>
              </>
            )}
            <button type="button" onClick={() => void loaded.reload()}>
              Refresh
            </button>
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
      <Title>History of {tenant ?? environment}</Title>
      <Applications />
      <Section title="Revisions">
        <Show loaded={loaded}>
          {(first) => {
            const list = [...first, ...older];
            return (
              <>
                {list.length === 0 && <p className="quiet">Nothing was published yet.</p>}
                <ol className="log" aria-label="Revisions">
                  {list.map((revision, i) => {
                    const before = list[i + 1];
                    const complete = before !== undefined || revision.revision === 1;
                    return (
                      <li key={revision.revision}>
                        <h3>
                          Revision {revision.revision}
                          {i === 0 && ' (in effect)'}
                        </h3>
                        {revision.config.issuedAtMs !== undefined && (
                          <p className="quiet">{time(revision.config.issuedAtMs)}</p>
                        )}
                        {sayKills(revision, before).map((line) => (
                          <p key={line}>{line}</p>
                        ))}
                        {complete && (
                          <details>
                            <summary>Changes</summary>
                            <Changes
                              changes={diffPolicies(before?.content ?? {}, revision.content)}
                            />
                          </details>
                        )}
                        {i > 0 && can('rollback') && (
                          <Ask
                            label={`Roll back to ${revision.revision}`}
                            title={`Roll back to revision ${revision.revision}`}
                            tone="danger"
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
                      </li>
                    );
                  })}
                </ol>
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
      <Title
        side={
          allowed && (
            <button type="button" disabled={busy} onClick={verify}>
              Verify the log
            </button>
          )
        }
      >
        Audit log
      </Title>
      {!allowed && <p>You do not have permission to read the audit log.</p>}
      <Problem error={error} />
      <p role="status" className="hash">
        {result}
      </p>
      <Show loaded={loaded}>
        {(first) => (
          <>
            <ol className="log" aria-label="Audit log">
              {[...first, ...older].map((entry) => (
                <li key={entry.seq}>
                  <p>
                    <strong>{entry.actor}</strong> {sayEntry(entry)}
                    {entry.revision && `, revision ${entry.revision}`}
                    {entry.outcome === 'failed' && <span className="attention"> It failed.</span>}
                  </p>
                  {entry.reason && <p>{entry.reason}</p>}
                  <p className="quiet">
                    {entry.seq}.{' '}
                    <time dateTime={new Date(entry.atMs).toISOString()}>{time(entry.atMs)}</time>
                  </p>
                </li>
              ))}
            </ol>
            {button(older.at(-1) ?? first.at(-1), first.length)}
          </>
        )}
      </Show>
    </>
  );
}
