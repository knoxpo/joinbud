import {
  configured,
  createFeatures,
  type EvaluationContext,
  type FeatureConfig,
  type FeatureManifest,
  FeaturesError,
  type Issue,
  type JsonValue,
} from '@joinbud/features';
import { diffPolicies, type PolicyMap, staleFeatures } from '@joinbud/features/analysis';
import {
  canonicalJson,
  parseJson,
  validateConfig,
  validateTenantConfig,
} from '@joinbud/features/schema';
import type {
  AuditEntry,
  Draft,
  Kill,
  Permission,
  Propagation,
  Revision,
} from '@joinbud/features-server/control';
import {
  type ReactNode,
  type SubmitEvent,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { type AdminClient, AdminError } from './index.ts';

/** Properties of {@link FeatureConsole}. */
export interface FeatureConsoleProps {
  /** Client of the scope to show. Keep the same one between renders: another one starts over. */
  readonly client: AdminClient;
  /**
   * Whether to offer the actions of a permission. Default is all. This only tidies the page. The
   * control plane decides what the caller may do.
   * @param permission - Permission an action needs.
   * @returns False to leave the actions out.
   */
  readonly can?: (permission: Permission) => boolean;
}

/** Everything the console shows, loaded together. */
interface Data {
  readonly atMs: number;
  readonly manifest: FeatureManifest;
  /** Newest first. */
  readonly revisions: readonly Revision[];
  /** Undefined until they were read once. */
  readonly drafts?: readonly Draft[];
  /** Whether the drafts are from an earlier load, because the last one failed. */
  readonly draftsOutdated?: boolean;
  /** Like the next, undefined when it could not be read. */
  readonly audit?: readonly AuditEntry[];
  readonly propagation?: Propagation;
}

/**
 * Runs an action, tells its outcome and loads the state again. True when the action succeeded.
 * Only an emergency starts while another action is still running. Its name is told if it fails.
 */
type Run = (action: () => Promise<string>, emergency?: string) => Promise<boolean>;

interface SectionProps {
  readonly client: AdminClient;
  readonly can: (permission: Permission) => boolean;
  readonly data: Data;
  readonly run: Run;
}

const explanations: { readonly [code: string]: string } = {
  conflict:
    'Not done, because something was changed in the meantime. Check the current state, then decide whether to do it again.',
  'approval-required': 'Not done. The draft still needs an approval.',
  'own-draft': 'Not done. Somebody who did not write the draft has to approve it.',
  denied: 'Not done. You do not have permission for this.',
  unauthenticated: 'Not done. Sign in again.',
  'not-found': 'Not found. It may have been removed.',
  invalid: 'Not done. The control plane refused the input.',
};
const listIssues = (issues: readonly Issue[]) =>
  issues.map(({ path, code }) => `${path || 'document'}: ${code}`).join('; ');

/** Describe a failure. `lost` is what to add when the outcome of the request is unknown. */
function explain(error: unknown, lost = ' It is unknown whether the action was done.'): string {
  if (error instanceof FeaturesError) return error.message;
  if (!(error instanceof AdminError)) return `No answer from the control plane (${error}).${lost}`;
  // For example a proxy that stopped waiting, while the control plane went on.
  if (error.code === 'unexpected' || error.status >= 500)
    return `No usable answer (${error.code}, ${error.status}).${lost}`;
  const text = explanations[error.code] ?? `The request failed (${error.code}, ${error.status}).`;
  return error.issues.length ? `${text} ${listIssues(error.issues)}` : text;
}

const pretty = (value: unknown) => JSON.stringify(value, null, 2);
/** Look up a feature. Its name may be one that every object inherits, such as `toString`. */
const own = <T,>(map: { readonly [feature: string]: T }, feature: string): T | undefined =>
  Object.hasOwn(map, feature) ? map[feature] : undefined;
const time = (ms?: number) => (ms === undefined ? '' : new Date(ms).toLocaleString());

/** Parse what somebody typed. Repeated fields are refused, which JSON.parse would hide. */
function parse(text: string): unknown {
  const parsed = parseJson(text);
  if (!parsed.ok) throw new FeaturesError('invalid-options', 'Invalid JSON', parsed.issues);
  return parsed.value;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="features-section">
      <h3 id={id}>{title}</h3>
      {children}
    </section>
  );
}

interface TableProps {
  readonly caption: string;
  readonly head: readonly string[];
  /** The first cell of a row names the row, and is its key. */
  readonly rows: readonly (readonly [string | number, ...ReactNode[]])[];
}

function Table({ caption, head, rows }: TableProps) {
  return (
    <table className="features-table">
      <caption>{caption}</caption>
      <thead>
        <tr>
          {head.map((name) => (
            <th key={name} scope="col">
              {name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map(([name, ...cells]) => (
          <tr key={name}>
            <th scope="row">{name}</th>
            {cells.map((cell, i) => (
              <td key={head[i + 1]}>{cell}</td>
            ))}
          </tr>
        ))}
        {rows.length === 0 && (
          <tr>
            <td colSpan={head.length}>None</td>
          </tr>
        )}
      </tbody>
    </table>
  );
}

const Json = ({ value }: { value: unknown }) =>
  value === undefined ? 'None' : <pre>{pretty(value)}</pre>;

interface ActionFormProps {
  readonly className?: string;
  readonly children: ReactNode;
  /** Receives the fields. Return true to empty them. */
  readonly onAction: (field: (name: string) => string) => Promise<boolean> | boolean;
}

function ActionForm({ className, children, onAction }: ActionFormProps) {
  const submit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    if (await onAction((name) => String(fields.get(name) ?? ''))) form.reset();
  };
  return (
    <form className={className} onSubmit={submit}>
      {children}
    </form>
  );
}

const Reason = () => (
  <label>
    Reason <input name="reason" required maxLength={2000} />
  </label>
);

function killState(kill: Kill | undefined, nowMs: number): string {
  if (!kill) return 'Not killed';
  if (kill.untilMs === undefined) return 'Killed';
  return `${kill.untilMs > nowMs ? 'Killed until' : 'Lapsed at'} ${time(kill.untilMs)}`;
}

function FeatureList({ data: { manifest, revisions, atMs } }: SectionProps) {
  const { content = {}, kills = {} } = revisions[0] ?? {};
  // A kill switch outlives the removal of its feature from the definitions.
  const keys = [...new Set([...Object.keys(manifest.features), ...Object.keys(kills)])];
  return (
    <Section title="Features">
      <Table
        caption="Definitions, reviewed policies and kill switches"
        head={['Feature', 'Kind', 'Owner', 'Policy', 'Kill switch']}
        rows={keys.map((key) => {
          const definition = own(manifest.features, key);
          return [
            key,
            definition?.kind ?? 'No longer defined',
            definition?.owner,
            <Json key="policy" value={own(content, key)} />,
            killState(own(kills, key), atMs),
          ];
        })}
      />
    </Section>
  );
}

/** Stable, so that React calls it only when the element appears. */
const focus = (element: HTMLElement | null) => element?.focus();

interface Step {
  readonly feature: string;
  readonly killed: boolean;
  readonly reason: string;
}

function Emergency({ client, data: { manifest, revisions }, run }: SectionProps) {
  const [step, setStep] = useState<Step>();
  const [chosen, setChosen] = useState('');
  /** Steps without an answer yet. A second press must not send one again. */
  const [sending, setSending] = useState<readonly Step[]>([]);
  /** The step on the page, for an answer that arrives when another one is open. */
  const open = useRef(step);
  open.current = step;
  const kills = revisions[0]?.kills ?? {};
  const keys = [...new Set([...Object.keys(manifest.features), ...Object.keys(kills)])];
  const choices = keys.flatMap((key) => {
    const kill = own(kills, key);
    // A kill switch that lapses can be replaced by one that does not, also after it has lapsed.
    const canKill = Object.hasOwn(manifest.features, key) && (!kill || kill.untilMs !== undefined);
    return [...(canKill ? [`${key} (kill)`] : []), ...(kill ? [`${key} (restore)`] : [])];
  });
  const select = useRef<HTMLSelectElement>(null);
  const what = step?.killed ? 'Kill' : 'Restore';
  const sent = step !== undefined && sending.includes(step);
  return (
    <Section title="Emergency">
      <p>Takes effect without review. Clients follow when they next receive the configuration.</p>
      <ActionForm
        onAction={(field) => {
          const [feature = '', action] = field('feature').split(' ');
          const killed = action === '(kill)';
          // The one that was sent, when the same is asked again before its answer.
          const same = sending.find(
            (other) => other.feature === feature && other.killed === killed,
          );
          setStep(same ?? { feature, killed, reason: field('reason') });
          return false;
        }}
      >
        <label>
          Feature{' '}
          <select
            ref={select}
            name="feature"
            required
            // Empty when the choice is gone, for example because somebody else made it.
            value={choices.includes(chosen) ? chosen : ''}
            onChange={(event) => {
              setChosen(event.target.value);
              setStep(undefined);
            }}
          >
            <option value="">Choose one</option>
            {choices.map((choice) => (
              <option key={choice}>{choice}</option>
            ))}
          </select>
        </label>
        <Reason />
        <button type="submit">Continue</button>
      </ActionForm>
      {step && (
        // Focused as a whole, so that a repeated Enter key does not confirm.
        <fieldset className="features-confirm" ref={focus} tabIndex={-1}>
          <legend>
            {what} {step.feature}?
          </legend>
          <p>
            {step.killed
              ? 'Everyone in this scope loses the feature.'
              : 'The reviewed policy decides again.'}{' '}
            Reason: {step.reason}
          </p>
          {sent && <p>Sent. Waiting for the answer.</p>}
          <button
            type="button"
            aria-disabled={sent}
            onClick={() => {
              if (sent) return;
              setSending((list) => [...list, step]);
              run(async () => {
                const { revision, issues } = await client.emergency(step).finally(() => {
                  setSending((list) => list.filter((other) => other !== step));
                });
                // Another step may have been opened meanwhile.
                if (open.current === step) {
                  setStep(undefined);
                  setChosen('');
                  select.current?.form?.reset();
                }
                const text = `${step.killed ? 'Killed' : 'Restored'} ${step.feature} in revision ${revision.revision}.`;
                return issues.length
                  ? `${text} Check what was published earlier. Engines may refuse this revision, or it may lack an older kill switch: ${listIssues(issues)}`
                  : text;
              }, `${what} ${step.feature}`);
            }}
          >
            {what} now
          </button>
          <button
            type="button"
            onClick={() => {
              setStep(undefined);
              select.current?.focus();
            }}
          >
            Cancel
          </button>
        </fieldset>
      )}
    </Section>
  );
}

interface DraftProps extends SectionProps {
  readonly draft: Draft;
  /** Remember text that was not saved, or forget it with undefined. */
  readonly keep: (id: string, text: string | undefined) => void;
}

/** Whether a text says the same as some content, however it is formatted. */
function says(text: string, content: PolicyMap): boolean {
  try {
    const parsed = parseJson(text);
    return parsed.ok && canonicalJson(parsed.value) === canonicalJson(content);
  } catch {
    // Nested too deeply to compare.
    return false;
  }
}

function DraftEditor({ client, data, run, draft, keep }: DraftProps) {
  /** Draft the text started from. */
  const [base, setBase] = useState(draft);
  const [text, setText] = useState(() => pretty(draft.content));
  const [seen, setSeen] = useState(draft);
  const [outdated, setOutdated] = useState(false);
  /** Text that says the same as `base`. */
  const [clean, setClean] = useState(text);
  /** Text that was sent, while it is unknown whether it was saved. */
  const [sent, setSent] = useState<string>();
  /** What the page shows, for a save that is answered later. */
  const latest = useRef({ base, text, digest: draft.digest });
  latest.current = { base, text, digest: draft.digest };
  const area = useRef<HTMLTextAreaElement>(null);
  const adopt = (next: Draft) => {
    setBase(next);
    setText(pretty(next.content));
    setClean(pretty(next.content));
    setSent(undefined);
    setOutdated(false);
  };
  // Until it is known which text is stored, all of it counts as unsaved.
  const unsaved = sent === undefined && text === clean ? undefined : text;
  // Only after a load: right after saving, the page still has the previous version. The digest does
  // not tell, because somebody may have put the previous content back.
  if (seen !== draft) {
    setSeen(draft);
    const arrived = sent !== undefined && says(sent, draft.content);
    if (draft.digest === base.digest && !arrived) setOutdated(false);
    else if (arrived || says(text, draft.content)) {
      // For example the own save, when its answer is late or lost.
      setBase(draft);
      setClean(says(text, draft.content) ? text : (sent ?? text));
      setSent(undefined);
      setOutdated(false);
    } else if (unsaved === undefined) adopt(draft);
    else setOutdated(true);
  }
  useEffect(() => keep(draft.id, unsaved), [keep, draft.id, unsaved]);
  return (
    <ActionForm
      onAction={async () => {
        await run(async () => {
          // With the digest the text started from, so that it cannot replace what others wrote.
          // The page told whether newer content exists, so saving means that it was considered.
          const content = parse(text) as PolicyMap;
          setSent(text);
          const saved = await client
            .updateDraft(base.id, base.digest, content, data.revisions[0]?.contentRevision ?? 0)
            .catch((error) => {
              // Refused for certain, so only an earlier save can still be unknown.
              // ponytail: remembers one text. After two lost answers in a row the first is
              // forgotten, and may be called somebody else's. Keep a list if that matters.
              if (error instanceof AdminError && error.code !== 'unexpected' && error.status < 500)
                setSent(latest.current.base === base ? sent : undefined);
              throw error;
            });
          setSent(undefined);
          const told = `Saved draft ${saved.id}. It needs approval again.`;
          // The page may have gone on to this version or a newer one before the answer came.
          if (latest.current.base !== base) return told;
          setBase(saved);
          // An emergency may have loaded this version before its answer came.
          if (latest.current.digest === saved.digest) setOutdated(false);
          // Somebody may have typed on while it was being saved.
          const now = latest.current.text;
          const unchanged = now === text || now === pretty(saved.content);
          setClean(unchanged ? now : text);
          keep(saved.id, unchanged ? undefined : now);
          return told;
        });
        // React holds the text, so the form must not be emptied.
        return false;
      }}
    >
      <label>
        Policies as JSON
        <textarea
          ref={area}
          rows={12}
          spellCheck={false}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
      </label>
      {outdated && (
        <p className="features-warning">
          Somebody else changed this draft, so your text cannot be saved. Copy what you need, then{' '}
          <button
            type="button"
            onClick={() => {
              adopt(draft);
              // The button goes away.
              area.current?.focus();
            }}
          >
            replace my text with the saved draft
          </button>
        </p>
      )}
      <button type="submit">Save draft</button>
    </ActionForm>
  );
}

function DraftItem(props: DraftProps) {
  const { client, can, data, run, draft } = props;
  const { id, digest, authors, approvals, schedule } = draft;
  const current = data.revisions[0];
  const heading = useId();
  // Compared here and not by the server, so that an approval is for exactly what is shown.
  const changes = diffPolicies(current?.content ?? {}, draft.content);
  return (
    <article aria-labelledby={heading} className="features-draft">
      <h4 id={heading}>Draft {id}</h4>
      <p>Written by {authors.join(', ')}.</p>
      {approvals.length ? (
        <ul>
          {approvals.map(({ by, atMs, note }) => (
            <li key={by}>
              Approved by {by}, {time(atMs)}
              {note && `: ${note}`}
            </li>
          ))}
        </ul>
      ) : (
        <p>No approvals yet.</p>
      )}
      {schedule && (
        <p>
          Planned for {time(schedule.atMs)} by {schedule.by}.
        </p>
      )}
      {draft.base !== (current?.contentRevision ?? 0) && (
        <p className="features-warning">
          Other content was published after this draft was written, so it cannot be published. Add
          those changes to the text and save it. The table shows what the draft would undo.
        </p>
      )}
      <Table
        caption={`Changes in draft ${id}`}
        head={['Feature', 'Before', 'After', 'Effect on assigned people']}
        rows={changes.map(({ feature, before, after, warnings }) => [
          feature,
          <Json key="before" value={before} />,
          <Json key="after" value={after} />,
          warnings.map(({ ruleId, effect }) => `${ruleId}: ${effect}`).join(', '),
        ])}
      />
      <button
        type="button"
        onClick={() =>
          run(async () => {
            const { issues } = await client.validate(id);
            return issues.length
              ? `Draft ${id} has problems: ${listIssues(issues)}`
              : `Draft ${id} is valid.`;
          })
        }
      >
        Validate
      </button>
      {can('draft') && (
        <>
          <DraftEditor {...props} />
          <button
            type="button"
            onClick={() =>
              run(async () => {
                await client.archiveDraft(id);
                return `Archived draft ${id}.`;
              })
            }
          >
            Archive
          </button>
        </>
      )}
      {can('approve') && (
        <ActionForm
          onAction={(field) =>
            run(async () => {
              await client.approve(id, digest, field('note') || undefined);
              return `Approved draft ${id}.`;
            })
          }
        >
          <label>
            Note (optional) <input name="note" maxLength={2000} />
          </label>
          <button type="submit">Approve</button>
        </ActionForm>
      )}
      {can('publish') && (
        <ActionForm
          onAction={(field) =>
            run(async () => {
              const { revision } = await client.publish(
                id,
                current?.revision ?? 0,
                field('reason'),
                digest,
              );
              return `Published revision ${revision.revision}.`;
            })
          }
        >
          <Reason />
          <button type="submit">Publish</button>
        </ActionForm>
      )}
    </article>
  );
}

function Drafts(props: SectionProps) {
  const { client, can, data, run } = props;
  const [unsaved, setUnsaved] = useState<{ readonly [id: string]: string | undefined }>({});
  const keep = useCallback(
    (id: string, text: string | undefined) => setUnsaved((all) => ({ ...all, [id]: text })),
    [],
  );
  const lost = Object.entries(unsaved).filter(
    ([id, text]) => text !== undefined && !data.drafts?.some((draft) => draft.id === id),
  );
  return (
    <Section title="Drafts">
      {can('draft') && (
        <button
          type="button"
          onClick={() =>
            run(async () => {
              const [newest] = await client.revisions();
              const { manifest } = data;
              const check =
                client.scope.tenantId === undefined ? validateConfig : validateTenantConfig;
              // One policy that no longer fits would make the server refuse every new draft.
              const [kept, left]: [PolicyMap, string[]] = [{}, []];
              for (const [key, policy] of Object.entries(newest?.content ?? {}))
                if (
                  check(manifest, {
                    ...newest?.config,
                    manifestId: manifest.id,
                    features: { [key]: policy },
                  }).ok
                )
                  Object.assign(kept, { [key]: policy });
                else left.push(key);
              const { id } = await client.createDraft(kept, newest?.contentRevision ?? 0);
              const text = `Created draft ${id} from the current policies.`;
              return left.length
                ? `${text} Left out, because they no longer fit the definitions: ${left.join(', ')}.`
                : text;
            })
          }
        >
          New draft
        </button>
      )}
      {!data.drafts && <p>The drafts have not been loaded.</p>}
      {data.drafts && data.draftsOutdated && (
        <p className="features-warning">
          The drafts could not be loaded again. This is an earlier state.
        </p>
      )}
      {data.drafts?.length === 0 && <p>No open drafts.</p>}
      {data.drafts?.map((draft) => (
        <DraftItem key={draft.id} {...props} draft={draft} keep={keep} />
      ))}
      {lost.map(([id, text]) => (
        <article key={id} className="features-draft">
          <label>
            Draft {id} is closed. This text was not saved
            <textarea rows={12} readOnly value={text} />
          </label>
          <button
            type="button"
            onClick={() =>
              run(async () => {
                keep(id, undefined);
                return `Discarded the text of draft ${id}.`;
              })
            }
          >
            Discard the text
          </button>
        </article>
      ))}
    </Section>
  );
}

function Revisions({ client, can, data: { revisions }, run }: SectionProps) {
  const [current, ...earlier] = revisions;
  return (
    <Section title="Revisions">
      <Table
        caption="Newest 100 revisions"
        head={['Revision', 'Published', 'Origin', 'Policies']}
        rows={revisions.map(({ revision, contentRevision, content, config }) => [
          revision,
          time(config.issuedAtMs),
          config.rollbackOf !== undefined
            ? `Rollback to ${config.rollbackOf}`
            : contentRevision === revision
              ? 'Draft'
              : 'Emergency',
          <details key="policies">
            <summary>Policies of revision {revision}</summary>
            <Json value={content} />
          </details>,
        ])}
      />
      {can('rollback') && current && earlier.length > 0 && (
        <ActionForm
          onAction={(field) =>
            run(async () => {
              const to = Number(field('to'));
              const { revision } = await client.rollback(to, current.revision, field('reason'));
              return `Restored the policies of revision ${to} as revision ${revision.revision}.`;
            })
          }
        >
          <label>
            Roll back to revision{' '}
            <select name="to">
              {earlier.map(({ revision }) => (
                <option key={revision}>{revision}</option>
              ))}
            </select>
          </label>
          <Reason />
          <button type="submit">Roll back</button>
        </ActionForm>
      )}
    </Section>
  );
}

function Audit({ client, data: { audit }, run }: SectionProps) {
  return (
    <Section title="Audit log">
      {audit ? (
        <>
          <Table
            caption="Entries, oldest first"
            head={['Entry', 'Time', 'Who', 'Action', 'Outcome', 'Concerns', 'Revision', 'Reason']}
            rows={audit.map((entry) => [
              entry.seq,
              time(entry.atMs),
              entry.actor,
              entry.action,
              entry.outcome,
              entry.feature ?? entry.draftId,
              entry.revision,
              entry.reason,
            ])}
          />
          <p>Starts with the newest 100 entries. A reload adds what happened since.</p>
          <button
            type="button"
            onClick={() =>
              run(async () => {
                const result = await client.verifyAudit();
                return result.ok
                  ? `The audit log is intact. ${result.length} entries, last hash ${result.hash}.`
                  : `The audit log is broken at entry ${result.seq}.`;
              })
            }
          >
            Verify the log
          </button>
        </>
      ) : (
        <p>The audit log could not be loaded, or you may not read it.</p>
      )}
    </Section>
  );
}

function Explorer({ client, can, data, run }: SectionProps) {
  const { environment, project, tenantId } = client.scope;
  const [result, setResult] = useState<Pick<TableProps, 'caption' | 'rows'>>();
  const show = (value: JsonValue, available: boolean) =>
    `${JSON.stringify(value)}${available ? '' : ' (unavailable)'}`;
  const explore = async (field: (name: string) => string) => {
    const input = parse(field('context'));
    if (typeof input !== 'object' || input === null || Array.isArray(input))
      throw new FeaturesError('invalid-context', 'The context is not a JSON object');
    const context = { nowMs: Date.now(), ...input, environment } as EvaluationContext;
    const id = field('with');
    if (id) {
      const changes = await client.simulate(id, [context]);
      setResult({
        caption: `Decisions that draft ${id} would change`,
        rows: changes.map(({ feature, before, after }) => [
          feature,
          show(after.value, after.available),
          after.reason,
          show(before.value, before.available),
        ]),
      });
      return `Draft ${id} changes ${changes.length} decisions.`;
    }
    const config = data.revisions[0]?.config;
    const scope = createFeatures({
      definitions: data.manifest,
      project: configured(project),
      environment,
      ...(config ? { config } : {}),
    }).scope(context);
    const decisions = Object.keys(data.manifest.features).map((key) => scope.lookup(key));
    setResult({
      caption: `Decisions of revision ${config?.revision ?? 0}`,
      rows: decisions.map(({ key, value, available, reason, ruleId }) => [
        key,
        show(value, available),
        reason,
        ruleId,
      ]),
    });
    return `Evaluated ${decisions.length} features.`;
  };
  // The policies of a tenant decide nothing without the project's, which this scope lacks.
  const own = tenantId === undefined;
  const drafts = (can('simulate') && data.drafts) || [];
  if (!own && !drafts.length)
    return (
      <Section title="Decision explorer">
        <p>In a tenant, only drafts can be explored.</p>
      </Section>
    );
  return (
    <Section title="Decision explorer">
      <p>
        Nothing is recorded as an exposure.
        {own && ' The current revision is evaluated here, without the policies of any tenant.'}
      </p>
      <ActionForm
        onAction={async (field) => {
          setResult(undefined);
          await run(() => explore(field));
          return false;
        }}
      >
        <label>
          Evaluate with{' '}
          <select name="with">
            {own && <option value="">Current revision</option>}
            {drafts.map(({ id }) => (
              <option key={id} value={id}>
                Draft {id}
              </option>
            ))}
          </select>
        </label>
        <label>
          Context as JSON
          <textarea
            name="context"
            rows={4}
            spellCheck={false}
            defaultValue={'{\n  "subjectId": "user-1"\n}'}
          />
        </label>
        <button type="submit">Evaluate</button>
      </ActionForm>
      {result && (
        <Table
          {...result}
          head={[
            'Feature',
            'Value',
            'Reason',
            result.caption.startsWith('Decisions that') ? 'Value now' : 'Rule',
          ]}
        />
      )}
    </Section>
  );
}

function Stale({ client, data: { manifest, revisions, atMs } }: SectionProps) {
  const config =
    client.scope.tenantId === undefined ? (revisions[0]?.config as FeatureConfig) : undefined;
  return (
    <Section title="Stale features">
      <Table
        caption="Features due for review or removal"
        head={['Feature', 'Owner', 'Why']}
        rows={staleFeatures(manifest, atMs, config).map(({ feature, owner, reasons }) => [
          feature,
          owner,
          reasons.join(', '),
        ])}
      />
    </Section>
  );
}

function Spread({ data: { propagation } }: SectionProps) {
  if (!propagation)
    return (
      <Section title="Propagation">
        <p>What clients reported could not be loaded.</p>
      </Section>
    );
  const { revision, publishedAtMs, clients, current, states, revisions } = propagation;
  return (
    <Section title="Propagation">
      <p>
        {current} of {clients} clients that reported lately have revision {revision}
        {publishedAtMs !== undefined && `, published ${time(publishedAtMs)}`}. Clients report this
        themselves.
      </p>
      <Table
        caption="Clients by revision"
        head={['Revision', 'Clients']}
        rows={Object.entries(revisions)}
      />
      <Table
        caption="Clients by connection state"
        head={['State', 'Clients']}
        rows={Object.entries(states)}
      />
    </Section>
  );
}

function Console({ client, can = () => true }: FeatureConsoleProps) {
  const [data, setData] = useState<Data>();
  const [message, setMessage] = useState('Loading.');
  const [busy, setBusy] = useState(false);
  const status = useRef<HTMLParagraphElement>(null);
  /** What the page shows, which load is the latest, and how many actions run. */
  const latest = useRef<{ data?: Data; load: number; busy: number }>({ load: 0, busy: 0 });
  const [acted, setActed] = useState(0);
  /** Whether an action was refused because of one that still runs. */
  const [refused, setRefused] = useState(false);
  /** Add to what was told, so that no outcome hides another. */
  const tell = (text: string) => setMessage((told) => `${told} ${text}`.trim());

  /** Load the state. The result tells which parts are missing. */
  const load = useCallback(async () => {
    const mine = ++latest.current.load;
    const show = (part: Partial<Data>) => {
      // A slow answer must not replace a newer one.
      if (mine !== latest.current.load) return;
      latest.current.data = { ...(latest.current.data as Data), ...part };
      setData(latest.current.data);
    };
    const known = latest.current.data?.audit ?? [];
    const readAudit = async () => {
      const entries = [...known];
      for (;;) {
        const next = await client.audit(entries.at(-1)?.seq);
        entries.push(...next);
        // The first page has the newest entries, later ones only what follows.
        if (!known.length || next.length < 100) return entries;
      }
    };
    const missing: string[] = [];
    /** Settle a part of the page that the emergency form must not depend on. */
    const optional = <T,>(part: Promise<T>) =>
      part.catch((error: unknown) => {
        if (!(error instanceof AdminError && error.code === 'denied'))
          missing.push(` A part could not be loaded. ${explain(error, '')}`);
        return undefined;
      });
    // Started at once, but shown only after the definitions and revisions.
    const parts = [
      optional(client.drafts()).then(
        (drafts) => () =>
          show(drafts ? { drafts, draftsOutdated: false } : { draftsOutdated: true }),
      ),
      optional(client.propagation()).then((propagation) => () => show({ propagation })),
      optional(readAudit()).then((audit) => () => show({ audit })),
    ];
    const [manifest, revisions] = await Promise.all([client.manifest(), client.revisions()]);
    show({ atMs: Date.now(), manifest, revisions });
    await Promise.all(parts.map(async (part) => (await part)()));
    return missing.join('');
  }, [client]);

  useEffect(() => {
    // Whatever an action told meanwhile matters more.
    const first = (text: string) => setMessage((told) => (told === 'Loading.' ? text : told));
    load().then(
      (missing) => first(`Loaded.${missing}`),
      (error) => first(`Loading failed. ${explain(error, '')}`),
    );
  }, [load]);

  const run: Run = async (action, emergency) => {
    // Buttons are not disabled meanwhile, because that would take the focus away from them.
    if (latest.current.busy && !emergency) {
      setRefused(true);
      return false;
    }
    // Emptied first, so that the same message is announced again.
    if (!latest.current.busy) setMessage('');
    latest.current.busy++;
    setBusy(true);
    let text: string;
    let ok = true;
    try {
      text = await action();
    } catch (error) {
      ok = false;
      text = `${emergency ? `${emergency}: ` : ''}${explain(error)}`;
    }
    // The outcome of an emergency does not wait for the page.
    if (emergency) {
      tell(text);
      text = '';
    }
    try {
      text += await load();
    } catch (error) {
      text += ` The page shows an older state, because loading failed: ${explain(error, '')}`;
    }
    latest.current.busy--;
    if (!latest.current.busy) {
      setBusy(false);
      setRefused(false);
    }
    tell(text);
    setActed((count) => count + 1);
    return ok;
  };

  // An action can remove the button that started it, for example with its draft.
  useEffect(() => {
    if (acted && document.activeElement === document.body) status.current?.focus();
  }, [acted]);

  const { project, environment, tenantId } = client.scope;
  const props = data && { client, can, data, run };
  return (
    <div className="features-console" aria-busy={busy}>
      <h2>
        Features of {project}, {environment}
        {tenantId !== undefined && `, tenant ${tenantId}`}
      </h2>
      <p role="status" className="features-status" ref={status} tabIndex={-1}>
        {message}
        {refused && ' Still busy with the previous action. Nothing else was started.'}
      </p>
      <button type="button" onClick={() => run(async () => 'Reloaded.')}>
        Reload
      </button>
      {props && (
        <>
          <FeatureList {...props} />
          {can('emergency') && <Emergency {...props} />}
          <Drafts {...props} />
          <Revisions {...props} />
          <Spread {...props} />
          <Explorer {...props} />
          <Stale {...props} />
          <Audit {...props} />
        </>
      )}
    </div>
  );
}

/**
 * Small reference console for one scope of a control plane: features, drafts, revisions, the
 * audit log and an emergency switch. It has class names but no styles. After every action it
 * loads the state again. It never repeats an action by itself.
 * @param props - Client and offered actions.
 * @returns The console.
 */
export function FeatureConsole(props: FeatureConsoleProps): ReactNode {
  // A new key for each client, so that nothing of one scope is shown or sent for another.
  const [shown, setShown] = useState({ client: props.client, key: 0 });
  if (shown.client !== props.client) setShown({ client: props.client, key: shown.key + 1 });
  return <Console key={shown.key} {...props} />;
}
