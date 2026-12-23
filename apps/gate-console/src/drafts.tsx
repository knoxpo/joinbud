import type { EvaluationContext } from '@joinbud/gate';
import { type DecisionChange, diffPolicies, type PolicyChange } from '@joinbud/gate/analysis';
import type { Draft } from '@joinbud/gate-server/control';
import { useInject, useSignalValue } from '@joinbud/react';
import { RouterLink, useRoute } from '@joinbud/react/router';
import { type SubmitEvent, useState } from 'react';
import { Session, useLoad } from './api.ts';
import { Ask, Difference, Problem, Section, Show, Title, useAction } from './kit.tsx';
import { navigate } from './navigate.ts';
import { attributeNames, describe, readTime, say, time } from './policy.ts';
import { type Scope, useScope } from './scope.tsx';
import { sayIssue } from './words.ts';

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
  if (!changes.length) return <p className="quiet">No rules change.</p>;
  return (
    <ul className="changes">
      {changes.map(({ feature, before, after, warnings }) => (
        <li key={feature}>
          <h3>
            <RouterLink href={href(`features/${encodeURIComponent(feature)}`)}>
              {feature}
            </RouterLink>
          </h3>
          <Difference before={describe(before)} after={describe(after)} />
          {/* The sentences are for reading. What is approved is this. */}
          <details open={String(describe(before)) === String(describe(after))}>
            <summary>Exact rules of {feature}</summary>
            <Difference before={exact(before)} after={exact(after)} />
          </details>
          {warnings.map(({ ruleId, effect }) => (
            <p key={`${ruleId} ${effect}`} className="attention">
              Rule “{ruleId}” {effects[effect]}.
            </p>
          ))}
        </li>
      ))}
    </ul>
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
      <Title>Drafts</Title>
      <Show loaded={drafts}>
        {(list) =>
          list.length === 0 ? (
            <div className="empty">
              <p>No open drafts. Change the rules of a feature to start one.</p>
              <RouterLink href={href('')}>Features</RouterLink>
            </div>
          ) : (
            <ul className="rows" aria-label="Drafts">
              {list.map((draft) => (
                <li key={draft.id}>
                  <div>
                    <RouterLink href={href(`drafts/${encodeURIComponent(draft.id)}`)}>
                      Draft {draft.id.slice(0, 8)}
                    </RouterLink>
                    <p>
                      {outdated(draft, scope)
                        ? 'Something was published since it was made.'
                        : diffPolicies(content, draft.content)
                            .map(({ feature }) => feature)
                            .join(', ') || 'No changes'}
                    </p>
                  </div>
                  <p className="facts">by {draft.authors.join(', ')}</p>
                  <p>{state(draft, scope)}</p>
                </li>
              ))}
            </ul>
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
    <div className="field" key={name}>
      <label htmlFor={`simulate-${name}`}>{label}</label>
      <input id={`simulate-${name}`} name={name} />
      {hint && <p className="hint">{hint}</p>}
    </div>
  );
  return (
    <Section
      title="Try it"
      hint="Describe somebody, and see which of their features this draft would change. Nothing is stored."
    >
      <form onSubmit={submit}>
        <div className="grid">
          {input('subjectId', 'User')}
          {tenant === undefined && input('tenantId', 'Tenant')}
          {custom.map(([name, type]) =>
            type === 'boolean' ? (
              <div className="field" key={name}>
                <label htmlFor={`simulate-${name}`}>{name}</label>
                <select id={`simulate-${name}`} name={`attribute.${name}`}>
                  <option value="">unknown</option>
                  <option value="true">yes</option>
                  <option value="false">no</option>
                </select>
              </div>
            ) : (
              input(
                `attribute.${name}`,
                name,
                type === 'string[]' ? 'Values, separated by commas' : undefined,
              )
            ),
          )}
        </div>
        <details>
          <summary>More about them</summary>
          <div className="grid">
            {input('anonymousId', 'Visitor')}
            {input('channel', 'Channel')}
            {input('capabilities', 'Capabilities', 'Values, separated by commas')}
          </div>
        </details>
        <Problem error={error} />
        <button type="submit" disabled={busy}>
          Simulate
        </button>
      </form>
      <div role="status">
        {changes && (
          <>
            {changes.length === 0 && <p>Nothing changes for them.</p>}
            {changes.length > 0 && (
              <div className="scroll">
                <table>
                  <caption>What changes for them</caption>
                  <thead>
                    <tr>
                      <th scope="col">Feature</th>
                      <th scope="col">Now</th>
                      <th scope="col">With this draft</th>
                    </tr>
                  </thead>
                  <tbody>
                    {changes.map(({ feature, before, after }) => (
                      <tr key={feature}>
                        <th scope="row">{feature}</th>
                        {[before, after].map((decision, i) => (
                          <td key={i === 0 ? 'before' : 'after'}>
                            {attributeNames[String(decision.value)] ?? say(decision.value)}{' '}
                            <span className="quiet">({reasonText(decision.reason)})</span>
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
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
        <p role="alert" className="problem">
          Somebody else changed {clash.join(', ')} too. This draft replaces those changes, so check
          them.
        </p>
      )}
      {draft.approvals.length > 0 && (
        <ul>
          {draft.approvals.map(({ by, atMs, note }) => (
            <li key={by}>
              {by} approved on {time(atMs)}
              {note && `: ${note}`}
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
            <button type="button" className="primary" disabled={busy} onClick={rebase}>
              Bring up to date
            </button>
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
      <div className="actions">
        {!old && can('approve') && !wrote && !approved && (
          <Ask
            label="Approve"
            title="Approve this draft"
            reason="Note"
            optional
            tone="primary"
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
              tone="primary"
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
                  <div className="field">
                    <label htmlFor="at">When</label>
                    <input id="at" name="at" type="datetime-local" required />
                  </div>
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
            tone="danger"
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
      </div>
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
      <Title>Draft {id.slice(0, 8)}</Title>
      <Show loaded={loaded}>
        {({ draft, issues }) => {
          // From the content whose digest is approved, not from another answer of the server.
          const changes = diffPolicies(content, draft.content);
          return (
            <>
              <p>
                By {draft.authors.join(', ')}. {draft.status === 'published' && 'It was published.'}
                {draft.status === 'archived' && 'It was archived.'}
              </p>
              {issues.length > 0 && (
                <div role="alert" className="problem">
                  <p>These rules do not fit the definitions, so they cannot be published.</p>
                  <ul>
                    {issues.map((issue) => (
                      <li key={`${issue.path} ${issue.code}`}>{sayIssue(issue)}</li>
                    ))}
                  </ul>
                </div>
              )}
              {draft.status === 'open' && (
                <>
                  <Section title="Changes">
                    <Changes changes={changes} />
                    {can('draft') && (
                      <ul className="inline" aria-label="Edit in this draft">
                        {changes.map(({ feature }) => (
                          <li key={feature}>
                            <RouterLink
                              className="button"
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
