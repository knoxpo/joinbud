import {
  type EvaluationContext,
  type FeatureConfig,
  type FeatureManifest,
  FeaturesError,
  type Issue,
  type SegmentMap,
  type TenantConfig,
} from '@joinbud/gate';
import {
  type DecisionChange,
  diffPolicies,
  diffSegments,
  type PolicyChange,
  type PolicyMap,
  type SegmentChange,
  simulate,
} from '@joinbud/gate/analysis';
import { canonicalJson, validateConfig, validateTenantConfig } from '@joinbud/gate/schema';
import { hashOf } from './hash.ts';
import { clientConfig } from './index.ts';

/** What a stream of revisions belongs to: an environment of a project, or one of its tenants. */
export interface ControlScope {
  /** Project identifier. */
  readonly project: string;
  /** Environment name. */
  readonly environment: string;
  /** Tenant, for tenant configuration. */
  readonly tenantId?: string;
}

/** Authenticated caller. */
export interface Principal {
  /** Stable identifier, recorded in the audit log. */
  readonly id: string;
}

/** Every permission the control plane asks for. */
export const permissions = [
  'client',
  'read',
  'audit',
  'draft',
  'simulate',
  'approve',
  'publish',
  'rollback',
  'emergency',
  'report',
] as const;

/** One permission. `client` covers the public part of the configuration only. */
export type Permission = (typeof permissions)[number];

/**
 * Decides whether a caller may do something. Only `true` allows it; any other result, and any
 * failure, denies. Look the caller up by `id`: a scheduled publication is authorized again
 * when it is due, with the identifier alone.
 */
export type Authorize = (
  principal: Principal,
  permission: Permission,
  scope: ControlScope,
) => boolean | Promise<boolean>;

/** A kill switch set by {@link ControlPlane.emergency}. */
export interface Kill {
  /** When it lapses, in Unix milliseconds. Absent means never. */
  readonly untilMs?: number;
}

/** One published revision. Never changes. */
export interface Revision {
  /** Position in the stream, from 1. */
  readonly revision: number;
  /** Last revision that a draft or a rollback published. 0 before the first. */
  readonly contentRevision: number;
  /** Reviewed policies, without kill switches set in an emergency. */
  readonly content: PolicyMap;
  /** Reviewed segments. Absent when there are none. */
  readonly segments?: SegmentMap;
  /** Kill switches in force, by feature. */
  readonly kills: { readonly [feature: string]: Kill };
  /** Configuration for engines: the content with the kill switches applied. */
  readonly config: FeatureConfig | TenantConfig;
}

/** Record of a review. */
export interface Approval {
  /** Reviewer. */
  readonly by: string;
  /** Time in Unix milliseconds. */
  readonly atMs: number;
  /** Reviewer's note. */
  readonly note?: string;
}

/** What a draft is about, for people. It changes no decision and is not part of an approval. */
export interface DraftAbout {
  /** Short name, at most 256 characters. */
  readonly title?: string;
  /** Why it is needed, at most 4,096 characters. */
  readonly description?: string;
}

/** Proposed content of the next revision. */
export interface Draft extends DraftAbout {
  /** Identifier, unique in its scope. */
  readonly id: string;
  /** `open` until it is published or archived. */
  readonly status: 'open' | 'published' | 'archived';
  /** Content revision the draft started from. 0 means that nothing was published. */
  readonly base: number;
  /** Proposed policies. */
  readonly content: PolicyMap;
  /** Proposed segments. Absent when there are none. */
  readonly segments?: SegmentMap;
  /** SHA-256 of `base`, `content` and `segments`. An approval is only valid for this digest. */
  readonly digest: string;
  /** Everyone who wrote part of it. None of them can approve it. */
  readonly authors: readonly string[];
  /** Reviews of the current digest. */
  readonly approvals: readonly Approval[];
  /** Planned publication. */
  readonly schedule?: Schedule;
}

/** Planned publication of a draft. */
export interface Schedule {
  /** Earliest publication time in Unix milliseconds. */
  readonly atMs: number;
  /** Who scheduled it, and publishes it. */
  readonly by: string;
  /** Reason for the audit log. */
  readonly reason: string;
}

/** What was done. */
export type AuditAction =
  | 'draft.create'
  | 'draft.update'
  | 'draft.approve'
  | 'draft.schedule'
  | 'draft.unschedule'
  | 'draft.archive'
  | 'publish'
  | 'rollback'
  | 'emergency.kill'
  | 'emergency.restore';

/** One entry of the audit log. Entries form a chain, because each contains the previous hash. */
export interface AuditEntry {
  /** Position in the log of its scope, from 1. */
  readonly seq: number;
  /** Time in Unix milliseconds. */
  readonly atMs: number;
  /** Who did it. */
  readonly actor: string;
  /** What was done. */
  readonly action: AuditAction;
  /** Permission it needed. */
  readonly permission: Permission;
  /** Where it was done. */
  readonly scope: ControlScope;
  /** Whether it succeeded. Only a scheduled publication can be recorded as failed. */
  readonly outcome: 'done' | 'failed';
  /** Revision in effect before. 0 means none. */
  readonly priorRevision: number;
  /** Revision this entry published. */
  readonly revision?: number;
  /** Draft concerned. */
  readonly draftId?: string;
  /** Digest of the draft concerned. */
  readonly digest?: string;
  /** Reason given by the actor, or the note of an approval. */
  readonly reason?: string;
  /** SHA-256 of the canonical JSON of the published revision, with its content and kill switches. */
  readonly revisionHash?: string;
  /** Reviews a publication relied on. */
  readonly approvals?: readonly Approval[];
  /** Revision a rollback restored. */
  readonly rollbackOf?: number;
  /** Feature an emergency action concerned. */
  readonly feature?: string;
  /** Difference between the published configuration and the one before. */
  readonly changes?: readonly PolicyChange[];
  /** Difference between the published segments and those before. Absent when there is none. */
  readonly segmentChanges?: readonly SegmentChange[];
  /** Hash of the previous entry. Empty for the first. */
  readonly previousHash: string;
  /** SHA-256 of the canonical JSON of all other fields. */
  readonly hash: string;
}

/** Everything one action writes. */
export interface Commit {
  /** The next audit entry. */
  readonly audit: AuditEntry;
  /** Revision published with it. */
  readonly revision?: Revision;
  /** New state of a draft. */
  readonly draft?: Draft;
}

/** What a client last said about itself. */
export interface ClientReport {
  /** Identifier of the client installation or server instance. Not a person. */
  readonly client: string;
  /** Status of its connection. */
  readonly state: 'initializing' | 'ready' | 'degraded' | 'stale' | 'closed';
  /** Revision in effect there. */
  readonly revision?: number;
  /** Time of the report in Unix milliseconds. */
  readonly atMs: number;
}

/**
 * Storage of the control plane. An implementation needs one transaction and one unique key:
 * `commit` stores all of its parts or none, and refuses an audit entry whose `seq` is not
 * exactly one more than the last of that scope. Every write goes through `commit`, so that
 * also rules out lost updates. Compare all fields of a scope; never join them to one string
 * without escaping. `@joinbud/gate-server/testing` checks an implementation.
 */
export interface ControlStore {
  /**
   * Last audit entry of a scope.
   * @param scope - Project, environment and optional tenant.
   */
  last(scope: ControlScope): Promise<AuditEntry | undefined>;
  /**
   * Up to `limit` audit entries after `seq`, in order.
   * @param scope - Project, environment and optional tenant.
   * @param seq - Only entries with a larger number.
   * @param limit - Largest number of results.
   */
  audit(scope: ControlScope, seq: number, limit: number): Promise<readonly AuditEntry[]>;
  /**
   * One revision, or the newest.
   * @param scope - Project, environment and optional tenant.
   * @param revision - Revision number. Without it, the newest.
   */
  revision(scope: ControlScope, revision?: number): Promise<Revision | undefined>;
  /**
   * Up to `limit` revisions older than `before`, newest first.
   * @param scope - Project, environment and optional tenant.
   * @param before - Only revisions with a smaller number.
   * @param limit - Largest number of results.
   */
  revisions(scope: ControlScope, before: number, limit: number): Promise<readonly Revision[]>;
  /**
   * One draft.
   * @param scope - Project, environment and optional tenant.
   * @param id - Draft identifier.
   */
  draft(scope: ControlScope, id: string): Promise<Draft | undefined>;
  /**
   * Drafts with status `open`.
   * @param scope - Project, environment and optional tenant.
   */
  drafts(scope: ControlScope): Promise<readonly Draft[]>;
  /**
   * Store everything, or return false when `audit.seq` is not the next one.
   * @param scope - Project, environment and optional tenant.
   * @param commit - Audit entry, and what changes with it.
   */
  commit(scope: ControlScope, commit: Commit): Promise<boolean>;
  /**
   * Keep the newest report of each client. May forget old ones.
   * @param scope - Project, environment and optional tenant.
   * @param report - State and revision of one client.
   */
  report(scope: ControlScope, report: ClientReport): Promise<void>;
  /**
   * Reports made at `sinceMs` or later.
   * @param scope - Project, environment and optional tenant.
   * @param sinceMs - Unix milliseconds.
   */
  reports(scope: ControlScope, sinceMs: number): Promise<readonly ClientReport[]>;
}

/** Why the control plane refused a request. */
export type ControlErrorCode =
  | 'denied'
  | 'not-found'
  | 'invalid'
  | 'conflict'
  | 'approval-required'
  | 'own-draft'
  | 'limit';

const messages: Record<ControlErrorCode, string> = {
  denied: 'Not permitted',
  'not-found': 'Not found',
  invalid: 'Invalid request',
  conflict: 'Something else was changed in the meantime',
  'approval-required': 'The draft lacks approvals',
  'own-draft': 'Authors cannot approve their own draft',
  limit: 'Too many open drafts',
};

/** Refusal by the control plane. Its message contains no input. */
export class ControlError extends Error {
  /** Stable machine-readable cause. */
  readonly code: ControlErrorCode;
  /** Problems found in policies. */
  readonly issues: readonly Issue[];
  /**
   * @param code - Cause.
   * @param issues - Problems found in policies.
   */
  constructor(code: ControlErrorCode, issues: readonly Issue[] = []) {
    super(messages[code]);
    this.name = 'ControlError';
    this.code = code;
    this.issues = issues;
  }
}

/** Settings of {@link createControlPlane}. */
export interface ControlPlaneOptions {
  /** Where everything is stored. */
  readonly store: ControlStore;
  /** Permission check. */
  readonly authorize: Authorize;
  /** Definitions of a scope, or undefined when the project or environment does not exist. */
  readonly manifest: (
    scope: ControlScope,
  ) => FeatureManifest | undefined | Promise<FeatureManifest | undefined>;
  /** Approvals a draft needs. Default 1. With 0, authors can publish alone. */
  readonly approvals?: number;
  /** Clock. Default `Date.now`. */
  readonly now?: () => number;
  /** Creates draft identifiers. A used one is refused. Default `crypto.randomUUID`. */
  readonly newId?: () => string;
  /**
   * Called for every denied request, for monitoring. The audit log leaves them out, so that
   * strangers cannot fill it.
   */
  readonly onDenied?: (
    principal: Principal,
    permission: Permission,
    scope: ControlScope,
    error?: unknown,
  ) => void;
}

/** Outcome of an action that published a revision. */
export interface Published {
  /** The new revision. */
  readonly revision: Revision;
  /**
   * Problems with what was published earlier. Only an emergency proceeds in spite of them. Either
   * content no longer fits the current definitions, and engines refuse the revision, or an older
   * kill switch no longer fits them, and is missing from the revision.
   */
  readonly issues: readonly Issue[];
}

/** How far the current revision has spread. */
export interface Propagation {
  /** Newest revision. 0 means none. */
  readonly revision: number;
  /** When it was published, in Unix milliseconds. */
  readonly publishedAtMs?: number;
  /** Clients that reported within the period. */
  readonly clients: number;
  /** Clients that have the newest revision. */
  readonly current: number;
  /** Clients by reported state. */
  readonly states: { readonly [state: string]: number };
  /** Clients by revision in effect; `none` for those without one. */
  readonly revisions: { readonly [revision: string]: number };
}

/** Result of checking the audit log. */
export type AuditVerification =
  | {
      /** The chain is intact. */
      readonly ok: true;
      /** Number of entries. */
      readonly length: number;
      /** Hash of the last entry. Compare it with a copy kept elsewhere to detect truncation. */
      readonly hash: string;
    }
  | {
      /** The chain is broken. */
      readonly ok: false;
      /** Position of the first entry that is missing or does not match. */
      readonly seq: number;
    };

/** Governance of feature configuration. Every method checks the caller's permission first. */
export interface ControlPlane {
  /**
   * Definitions of the scope. Needs `read`.
   * @param by - Caller.
   * @param scope - Project, environment and optional tenant.
   */
  manifest(by: Principal, scope: ControlScope): Promise<FeatureManifest>;
  /**
   * One revision, or the newest. Needs `read`.
   * @param by - Caller.
   * @param scope - Project, environment and optional tenant.
   * @param revision - Revision number. Without it, the newest.
   */
  revision(by: Principal, scope: ControlScope, revision?: number): Promise<Revision>;
  /**
   * Newest configuration without the policies clients must not see. Needs `client`.
   * @param by - Caller.
   * @param scope - Project, environment and optional tenant.
   */
  client(by: Principal, scope: ControlScope): Promise<Revision['config']>;
  /**
   * Up to 100 revisions older than `before`, newest first. Needs `read`.
   * @param by - Caller.
   * @param scope - Project, environment and optional tenant.
   * @param before - Only revisions with a smaller number.
   */
  revisions(by: Principal, scope: ControlScope, before?: number): Promise<readonly Revision[]>;
  /**
   * The newest 100 audit entries, or up to 100 after `seq`, in order. Needs `audit`.
   * @param by - Caller.
   * @param scope - Project, environment and optional tenant.
   * @param seq - Only entries with a larger number.
   */
  audit(by: Principal, scope: ControlScope, seq?: number): Promise<readonly AuditEntry[]>;
  /**
   * Recompute the audit chain. Needs `audit`.
   * @param by - Caller.
   * @param scope - Project, environment and optional tenant.
   */
  verifyAudit(by: Principal, scope: ControlScope): Promise<AuditVerification>;
  /**
   * One draft. Needs `read`.
   * @param by - Caller.
   * @param scope - Project, environment and optional tenant.
   * @param id - Draft identifier.
   */
  draft(by: Principal, scope: ControlScope, id: string): Promise<Draft>;
  /**
   * Open drafts. Needs `read`.
   * @param by - Caller.
   * @param scope - Project, environment and optional tenant.
   */
  drafts(by: Principal, scope: ControlScope): Promise<readonly Draft[]>;
  /**
   * Propose the complete policies of the next revision. Needs `draft`. A scope holds at most 100
   * open drafts. Kill switches are not part of a draft; see {@link ControlPlane.emergency}.
   * @param by - Caller.
   * @param scope - Project, environment and optional tenant.
   * @param content - Policies by feature.
   * @param base - `contentRevision` of the revision the content was made from, 0 for none. If
   * newer content was published since, the draft is refused with `conflict` instead of undoing it.
   * @param about - Title and description.
   * @param segments - Segments by name. Without them, those in effect stay.
   */
  createDraft(
    by: Principal,
    scope: ControlScope,
    content: unknown,
    base?: number,
    about?: DraftAbout,
    segments?: unknown,
  ): Promise<Draft>;
  /**
   * Replace the content of an open draft, starting from the newest content. Removes approvals
   * and the schedule. Needs `draft`.
   * @param by - Caller.
   * @param scope - Project, environment and optional tenant.
   * @param id - Draft identifier.
   * @param digest - Digest of the content the caller saw.
   * @param content - Policies by feature.
   * @param base - As for {@link ControlPlane.createDraft}.
   * @param about - Title and description. A missing one stays, and an empty one is removed.
   * @param segments - Segments by name. Without them, those of the draft stay, or it fails with
   * `conflict` when others were published since.
   */
  updateDraft(
    by: Principal,
    scope: ControlScope,
    id: string,
    digest: string,
    content: unknown,
    base?: number,
    about?: DraftAbout,
    segments?: unknown,
  ): Promise<Draft>;
  /**
   * Close a draft without publishing it. Needs `draft`.
   * @param by - Caller.
   * @param scope - Project, environment and optional tenant.
   * @param id - Draft identifier.
   */
  archiveDraft(by: Principal, scope: ControlScope, id: string): Promise<Draft>;
  /**
   * Check a draft against the current definitions, which may have changed since it was
   * written, and compare it with the newest content. Needs `read`.
   * @param by - Caller.
   * @param scope - Project, environment and optional tenant.
   * @param id - Draft identifier.
   */
  validate(
    by: Principal,
    scope: ControlScope,
    id: string,
  ): Promise<{
    readonly issues: readonly Issue[];
    readonly changes: readonly PolicyChange[];
    readonly segmentChanges?: readonly SegmentChange[];
  }>;
  /**
   * Show which decisions a draft would change. Nothing is stored. Needs `simulate`. The scope
   * sets the environment, and the tenant of a tenant scope. Decisions reveal policy, so this also
   * needs `read` in the project for a tenant scope, and in every tenant the contexts name.
   * @param by - Caller.
   * @param scope - Project, environment and optional tenant.
   * @param id - Draft identifier.
   * @param contexts - At most 100 contexts, with identities of at most 256 characters.
   */
  simulate(
    by: Principal,
    scope: ControlScope,
    id: string,
    contexts: readonly EvaluationContext[],
  ): Promise<readonly DecisionChange[]>;
  /**
   * Approve exactly the content that was reviewed. Needs `approve`.
   * @param by - Caller.
   * @param scope - Project, environment and optional tenant.
   * @param id - Draft identifier.
   * @param digest - Digest of the reviewed content.
   * @param note - Remark for the audit log.
   */
  approve(
    by: Principal,
    scope: ControlScope,
    id: string,
    digest: string,
    note?: string,
  ): Promise<Draft>;
  /**
   * Publish an approved draft. Needs `publish`.
   * @param by - Caller.
   * @param scope - Project, environment and optional tenant.
   * @param id - Draft identifier.
   * @param expectedRevision - Newest revision the caller knows. 0 means none.
   * @param reason - Reason for the audit log.
   * @param digest - Digest of the content the caller saw. Without it, other content that was
   * approved in the meantime is published.
   */
  publish(
    by: Principal,
    scope: ControlScope,
    id: string,
    expectedRevision: number,
    reason: string,
    digest?: string,
  ): Promise<Published>;
  /**
   * Publish an approved draft later, or cancel that with `atMs` undefined. Needs `publish`.
   * An emergency in the meantime does not prevent it; other publications do.
   * @param by - Caller.
   * @param scope - Project, environment and optional tenant.
   * @param id - Draft identifier.
   * @param atMs - When to publish, in Unix milliseconds.
   * @param reason - Reason for the audit log.
   * @param digest - Digest of the content the caller saw. Without it, other content that is
   * approved later is published.
   */
  schedule(
    by: Principal,
    scope: ControlScope,
    id: string,
    atMs: number | undefined,
    reason: string,
    digest?: string,
  ): Promise<Draft>;
  /**
   * Publish the drafts that are due. The host calls this from a timer or cron job; it is not
   * offered over HTTP. Checks the permission of whoever scheduled each draft again. A draft
   * that cannot be published loses its schedule, which the audit log records as failed.
   * @param scope - Project, environment and optional tenant.
   */
  runDue(scope: ControlScope): Promise<readonly Published[]>;
  /**
   * Publish the content of an earlier revision again. Kill switches stay as they are now.
   * Needs `rollback`.
   * @param by - Caller.
   * @param scope - Project, environment and optional tenant.
   * @param to - Revision whose content to publish.
   * @param expectedRevision - Newest revision the caller knows.
   * @param reason - Reason for the audit log.
   */
  rollback(
    by: Principal,
    scope: ControlScope,
    to: number,
    expectedRevision: number,
    reason: string,
  ): Promise<Published>;
  /**
   * Switch a feature off at once, or lift that again, without review. Needs `emergency`. In a
   * tenant scope it denies the feature to that tenant.
   * @param by - Caller.
   * @param scope - Project, environment and optional tenant.
   * @param action - Feature and what to do with it.
   */
  emergency(
    by: Principal,
    scope: ControlScope,
    action: {
      /** Feature key. */
      readonly feature: string;
      /** True to switch the feature off. */
      readonly killed: boolean;
      /** Reason for the audit log. */
      readonly reason: string;
      /** When the kill switch lapses. Not available for tenants. */
      readonly untilMs?: number;
    },
  ): Promise<Published>;
  /**
   * Store what a client says about itself. Needs `report`.
   * @param by - Caller.
   * @param scope - Project, environment and optional tenant.
   * @param report - State and revision of one client.
   */
  report(by: Principal, scope: ControlScope, report: Omit<ClientReport, 'atMs'>): Promise<void>;
  /**
   * Summarize the reports of the last `periodMs`. Needs `read`.
   * @param by - Caller.
   * @param scope - Project, environment and optional tenant.
   * @param periodMs - Length of the period in milliseconds. Default five minutes.
   */
  propagation(by: Principal, scope: ControlScope, periodMs?: number): Promise<Propagation>;
}

function checkText(value: unknown, max = 256): asserts value is string {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.length > max ||
    /\p{Surrogate}/u.test(value)
  )
    throw new ControlError('invalid');
}
function checkInteger(
  value: unknown,
  min = 0,
  max = Number.MAX_SAFE_INTEGER,
): asserts value is number {
  if (!Number.isSafeInteger(value) || (value as number) < min || (value as number) > max)
    throw new ControlError('invalid');
}
/** Newest content, which must be what the caller knows if the caller says so. */
function baseOf(current: Revision | undefined, known: unknown): number {
  const base = current?.contentRevision ?? 0;
  if (known !== undefined) {
    checkInteger(known);
    if (known !== base) throw new ControlError('conflict');
  }
  return base;
}
/** What is reviewed. Without segments there is no field for them. */
type Reviewed = Pick<Draft, 'content' | 'segments'>;
const isObject = (value: unknown): value is object =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const reviewed = ({ content, segments }: Reviewed): Reviewed => ({
  content,
  ...(segments && Object.keys(segments).length ? { segments } : {}),
});
const isEmpty = (segments: unknown) =>
  segments === undefined || (isObject(segments) && !Object.keys(segments).length);
/** Differences in segments, for a place that has none otherwise. */
function segmentChanges(before: SegmentMap = {}, after: SegmentMap = {}) {
  const changes = diffSegments(before, after);
  return changes.length ? { segmentChanges: changes } : {};
}
const segmentsOf = (config: Revision['config'] | undefined) =>
  config && 'segments' in config ? config.segments : undefined;
/** Latest time a `Date` can hold, which is also the limit in a configuration. */
const latest = 8_640_000_000_000_000;
/** Refused although nothing is known to be wrong with the action, so a schedule is kept. */
class Temporary extends ControlError {}
const reportStates = ['initializing', 'ready', 'degraded', 'stale', 'closed'];
/** Attempts to commit before giving up. Each failure means that someone else succeeded. */
const attempts = 50;
const page = 100;

/** What an action writes besides the fields every audit entry has. */
interface Step<T> {
  readonly entry: Pick<AuditEntry, 'action' | 'permission'> & Partial<AuditEntry>;
  readonly revision?: Revision;
  readonly draft?: Draft;
  readonly result: T;
}

/**
 * Create a control plane. It needs no server of its own: call it from the host's code, or offer
 * it over HTTP with `createFeaturesHandler`.
 * @param options - Storage, permissions and definitions.
 * @returns The control plane.
 */
export function createControlPlane(options: ControlPlaneOptions): ControlPlane {
  const { store, authorize, onDenied } = options;
  const approvals = options.approvals ?? 1;
  checkInteger(approvals);
  const now = options.now ?? Date.now;
  const newId = options.newId ?? (() => crypto.randomUUID());

  async function permit(by: Principal, permission: Permission, scope: ControlScope) {
    let failure: unknown;
    let failed = false;
    try {
      if ((await authorize(by, permission, scope)) === true) return;
    } catch (error) {
      failure = error;
      failed = true;
    }
    try {
      void Promise.resolve(onDenied?.(by, permission, scope, failure)).catch(() => {});
    } catch {
      // Failing to report a denial must not change the answer.
    }
    throw new (failed ? Temporary : ControlError)('denied');
  }
  /** Check the scope and the permission. Nothing is read from storage before this passes. */
  async function enter(by: Principal, permission: Permission, scope: ControlScope) {
    const { project, environment, tenantId } = scope;
    checkText(project);
    checkText(environment);
    if (tenantId !== undefined) checkText(tenantId);
    // Without other fields, so that storage and permission checks see the same scope.
    const checked = Object.freeze({
      project,
      environment,
      ...(tenantId === undefined ? {} : { tenantId }),
    });
    if (typeof by?.id !== 'string' || !by.id) throw new ControlError('denied');
    await permit(by, permission, checked);
    return checked;
  }
  async function manifestOf(scope: ControlScope) {
    const manifest = await options.manifest(scope);
    if (!manifest) throw new ControlError('not-found');
    return manifest;
  }
  async function find(scope: ControlScope, id: string) {
    checkText(id);
    const draft = await store.draft(scope, id);
    if (!draft) throw new ControlError('not-found');
    return draft;
  }
  async function open(scope: ControlScope, id: string) {
    const draft = await find(scope, id);
    if (draft.status !== 'open') throw new ControlError('conflict');
    return draft;
  }

  function build(
    scope: ControlScope,
    manifest: FeatureManifest,
    revision: number,
    { content, segments }: { readonly content: unknown; readonly segments?: unknown },
    kills: Revision['kills'] = {},
    rollbackOf?: number,
  ) {
    const features: Record<string, object> = { ...(content as PolicyMap) };
    const lost: Issue[] = [];
    for (const [feature, { untilMs }] of Object.entries(kills)) {
      const definition = Object.hasOwn(manifest.features, feature)
        ? manifest.features[feature]
        : undefined;
      if (!definition || (scope.tenantId !== undefined && !definition.authority?.tenant)) {
        // Including it would make engines refuse everything. Leaving it out lifts it for engines
        // that still have the old definitions, so somebody has to decide that.
        if (untilMs === undefined || untilMs > now())
          lost.push({
            path: `features.${feature}`,
            code: definition ? 'authority' : 'unknown-feature',
          });
        continue;
      }
      features[feature] = {
        ...features[feature],
        ...(scope.tenantId === undefined
          ? { killSwitch: true, ...(untilMs === undefined ? {} : { killSwitchUntilMs: untilMs }) }
          : { deny: true }),
      };
    }
    const config = {
      schemaVersion: segments === undefined ? 1 : 2,
      revision,
      ...scope,
      manifestId: manifest.id,
      issuedAtMs: now(),
      ...(rollbackOf === undefined ? {} : { rollbackOf }),
      ...(segments === undefined ? {} : { segments }),
      features,
    } as FeatureConfig | TenantConfig;
    const checked = (scope.tenantId === undefined ? validateConfig : validateTenantConfig)(
      manifest,
      config,
    );
    if (checked.ok) return { config: checked.value, issues: lost };
    const known = new Set(checked.issues.map(({ path }) => path));
    return { config, issues: [...checked.issues, ...lost.filter(({ path }) => !known.has(path))] };
  }
  /** Validate the content of a draft and return a private copy. */
  function reviewable(
    scope: ControlScope,
    manifest: FeatureManifest,
    content: unknown,
    segments: unknown,
  ): Reviewed {
    if (!isObject(content)) throw new ControlError('invalid', [{ path: 'features', code: 'type' }]);
    const { config, issues } = build(scope, manifest, 1, {
      content,
      ...(isEmpty(segments) ? {} : { segments }),
    });
    const switches = Object.entries(config.features).flatMap(([feature, policy]) =>
      ['killSwitch', 'killSwitchUntilMs']
        .filter((field) => Object.hasOwn(Object(policy), field))
        .map((field): Issue => ({ path: `features.${feature}.${field}`, code: 'authority' })),
    );
    if (issues.length || switches.length)
      throw new ControlError('invalid', [...issues, ...switches]);
    const checked = segmentsOf(config);
    return { content: config.features, ...(checked ? { segments: checked } : {}) };
  }

  const lines = new Map<string, Promise<unknown>>();
  /**
   * One action at a time in each scope, so that actions of this process do not make each other
   * start again. Emergencies have a line of their own, which the others let pass.
   */
  function act<T>(
    by: Principal,
    scope: ControlScope,
    decide: (current: Revision | undefined) => Promise<Step<T>>,
    urgent = false,
  ): Promise<T> {
    const key = canonicalJson(scope);
    const line = `${urgent}${key}`;
    const turn = (lines.get(line) ?? Promise.resolve()).then(() =>
      attempt(by, scope, decide, urgent ? undefined : () => lines.get(`true${key}`)),
    );
    const settled = turn.then(
      () => {},
      () => {},
    );
    lines.set(line, settled);
    void settled.then(() => {
      if (lines.get(line) === settled) lines.delete(line);
    });
    return turn;
  }
  /** Read, decide and commit, again from the start whenever another process was faster. */
  async function attempt<T>(
    by: Principal,
    scope: ControlScope,
    decide: (current: Revision | undefined) => Promise<Step<T>>,
    emergencies?: () => Promise<unknown> | undefined,
  ): Promise<T> {
    for (let count = 0; count < attempts; count++) {
      await emergencies?.();
      // First, so that anything written after it makes the commit fail.
      const last = await store.last(scope);
      const current = await store.revision(scope);
      const { entry, revision, draft, result } = await decide(current);
      const unsigned: Omit<AuditEntry, 'hash'> = {
        outcome: 'done',
        ...entry,
        ...(draft ? { draftId: draft.id, digest: draft.digest } : {}),
        ...(revision
          ? {
              revision: revision.revision,
              revisionHash: await hashOf(revision),
              changes: diffPolicies(current?.config.features ?? {}, revision.config.features),
              ...segmentChanges(segmentsOf(current?.config), segmentsOf(revision.config)),
            }
          : {}),
        seq: (last?.seq ?? 0) + 1,
        atMs: now(),
        actor: by.id,
        scope,
        priorRevision: current?.revision ?? 0,
        previousHash: last?.hash ?? '',
      };
      const audit = { ...unsigned, hash: await hashOf(unsigned) };
      const written = await store.commit(scope, {
        audit,
        ...(revision ? { revision } : {}),
        ...(draft ? { draft } : {}),
      });
      if (written === true) return result;
    }
    throw new Temporary('conflict');
  }

  const without = ({ schedule: _schedule, ...draft }: Draft): Draft => draft;
  /** Title and description after a change. */
  function described(about: DraftAbout = {}, old: DraftAbout = {}): DraftAbout {
    const read = (name: keyof DraftAbout, max: number): DraftAbout => {
      const text = about[name] === undefined ? old[name] : about[name];
      if (text === undefined || text === '') return {};
      checkText(text, max);
      return { [name]: text };
    };
    return { ...read('title', 256), ...read('description', 4_096) };
  }

  async function publishDraft(
    by: Principal,
    scope: ControlScope,
    id: string,
    reason: string,
    expected: {
      readonly revision?: number;
      readonly schedule?: Schedule;
      readonly digest?: string;
    },
  ) {
    const manifest = await manifestOf(scope);
    return act<Published>(by, scope, async (current) => {
      const draft = await open(scope, id);
      if (expected.revision !== undefined && expected.revision !== (current?.revision ?? 0))
        throw new ControlError('conflict');
      if (expected.digest !== undefined && expected.digest !== draft.digest)
        throw new ControlError('conflict');
      if (
        expected.schedule &&
        canonicalJson(expected.schedule) !== canonicalJson(draft.schedule ?? null)
      )
        throw new ControlError('conflict');
      // Publishing a draft written for older content would silently undo what came since.
      if (draft.base !== (current?.contentRevision ?? 0)) throw new ControlError('conflict');
      // Approval is for exact content, so make sure that this is it.
      if ((await hashOf({ base: draft.base, ...reviewed(draft) })) !== draft.digest)
        throw new ControlError('invalid', [{ path: 'digest', code: 'invalid-value' }]);
      if (draft.approvals.length < approvals) throw new ControlError('approval-required');
      const number = (current?.revision ?? 0) + 1;
      const kills = current?.kills ?? {};
      const { config, issues } = build(scope, manifest, number, reviewed(draft), kills);
      if (issues.length) throw new ControlError('invalid', issues);
      const revision = {
        revision: number,
        contentRevision: number,
        ...reviewed(draft),
        kills,
        config,
      };
      return {
        entry: { action: 'publish', permission: 'publish', reason, approvals: draft.approvals },
        revision,
        draft: { ...without(draft), status: 'published' },
        result: { revision, issues },
      };
    });
  }

  const plane: ControlPlane = {
    async manifest(by, scope) {
      return manifestOf(await enter(by, 'read', scope));
    },
    async revision(by, scope, number) {
      const at = await enter(by, 'read', scope);
      if (number !== undefined) checkInteger(number, 1);
      const revision = await store.revision(at, number);
      if (!revision) throw new ControlError('not-found');
      return revision;
    },
    async client(by, scope) {
      const at = await enter(by, 'client', scope);
      const manifest = await manifestOf(at);
      const revision = await store.revision(at);
      if (!revision) throw new ControlError('not-found');
      return clientConfig(manifest, revision.config);
    },
    async revisions(by, scope, before = Number.MAX_SAFE_INTEGER) {
      const at = await enter(by, 'read', scope);
      checkInteger(before);
      return store.revisions(at, before, page);
    },
    async audit(by, scope, seq) {
      const at = await enter(by, 'audit', scope);
      if (seq !== undefined) checkInteger(seq);
      const after = seq ?? Math.max(0, ((await store.last(at))?.seq ?? 0) - page);
      return store.audit(at, after, page);
    },
    async verifyAudit(by, scope) {
      const at = await enter(by, 'audit', scope);
      // First, because its entry was written with it and must therefore turn up below.
      const newest = (await store.revision(at))?.revision ?? 0;
      let [seq, previousHash] = [0, ''];
      /** The previous revision. */
      let known: Omit<Revision, 'config'> = {
        revision: 0,
        contentRevision: 0,
        content: {},
        kills: {},
      };
      const equal = (a: unknown, b: unknown) => canonicalJson(a) === canonicalJson(b);
      const authors = new Set<string>();
      const author = (entry: Partial<AuditEntry>, person: string) =>
        JSON.stringify([entry.draftId, person]);
      const reviews = new Set<string>();
      const review = (entry: Partial<AuditEntry>, reviewer: string) =>
        JSON.stringify([entry.draftId, entry.digest, reviewer]);
      for (;;) {
        const entries = await store.audit(at, seq, page);
        if (!entries.length) break;
        for (const { hash, ...entry } of entries) {
          seq++;
          const linked =
            entry.seq === seq &&
            entry.previousHash === previousHash &&
            canonicalJson(entry.scope) === canonicalJson(at);
          if (!linked || (await hashOf(entry)) !== hash) return { ok: false, seq };
          if (entry.action === 'draft.create' || entry.action === 'draft.update')
            authors.add(author(entry, entry.actor));
          if (entry.action === 'draft.approve') reviews.add(review(entry, entry.actor));
          if (entry.revision !== undefined) {
            const revision = await store.revision(at, entry.revision);
            if (!revision || (await hashOf(revision)) !== entry.revisionHash)
              return { ok: false, seq };
            // A database may have been changed between the review and the publication.
            const { kills } = revision;
            const content = reviewed(revision);
            const base = known.contentRevision;
            let sound: boolean;
            if (entry.feature !== undefined) {
              // An emergency changes one kill switch and nothing else.
              const { [entry.feature]: _now, ...others } = kills;
              const { [entry.feature]: _before, ...othersBefore } = known.kills;
              sound =
                equal(others, othersBefore) &&
                equal(content, reviewed(known)) &&
                revision.contentRevision === base;
            } else {
              sound = equal(kills, known.kills) && revision.contentRevision === entry.revision;
              if (entry.rollbackOf !== undefined) {
                const target = await store.revision(at, entry.rollbackOf);
                sound &&= target !== undefined && equal(content, reviewed(target));
              } else
                sound &&=
                  (await hashOf({ base, ...content })) === entry.digest &&
                  entry.approvals?.every(
                    ({ by }) => reviews.has(review(entry, by)) && !authors.has(author(entry, by)),
                  ) === true;
            }
            if (!sound) return { ok: false, seq };
            known = revision;
          }
          previousHash = hash;
        }
      }
      return newest > known.revision
        ? { ok: false, seq: seq + 1 }
        : { ok: true, length: seq, hash: previousHash };
    },
    async draft(by, scope, id) {
      return find(await enter(by, 'read', scope), id);
    },
    async drafts(by, scope) {
      return store.drafts(await enter(by, 'read', scope));
    },
    async createDraft(by, scope, input, madeFrom, about, segments) {
      const at = await enter(by, 'draft', scope);
      const manifest = await manifestOf(at);
      const text = described(about);
      const id = newId();
      return act(by, at, async (current) => {
        const content = reviewable(at, manifest, input, segments ?? current?.segments);
        if (await store.draft(at, id)) throw new ControlError('conflict');
        if ((await store.drafts(at)).length >= page) throw new ControlError('limit');
        const base = baseOf(current, madeFrom);
        const draft: Draft = {
          id,
          status: 'open',
          ...text,
          base,
          ...content,
          digest: await hashOf({ base, ...content }),
          authors: [by.id],
          approvals: [],
        };
        return { entry: { action: 'draft.create', permission: 'draft' }, draft, result: draft };
      });
    },
    async updateDraft(by, scope, id, digest, input, madeFrom, about, segments) {
      const at = await enter(by, 'draft', scope);
      const manifest = await manifestOf(at);
      // If somebody changes the draft after this, the digest below is another one.
      const known = segments ?? (await store.draft(at, id))?.segments;
      const content = reviewable(at, manifest, input, known);
      return act(by, at, async (current) => {
        const old = await open(at, id);
        if (old.digest !== digest) throw new ControlError('conflict');
        const base = baseOf(current, madeFrom);
        // The segments that the draft keeps may be older than the content it is based on from now
        // on. Whoever does not say which ones they want would undo what others published.
        if (
          (segments === undefined || segments === null) &&
          old.base !== base &&
          canonicalJson(old.segments ?? {}) !== canonicalJson(current?.segments ?? {})
        )
          throw new ControlError('conflict');
        const {
          title: _title,
          description: _description,
          segments: _segments,
          ...rest
        } = without(old);
        const draft: Draft = {
          ...rest,
          ...described(about, old),
          base,
          ...content,
          digest: await hashOf({ base, ...content }),
          authors: [...new Set([...old.authors, by.id])],
          approvals: [],
        };
        return { entry: { action: 'draft.update', permission: 'draft' }, draft, result: draft };
      });
    },
    async archiveDraft(by, scope, id) {
      const at = await enter(by, 'draft', scope);
      return act(by, at, async () => {
        const draft: Draft = { ...without(await open(at, id)), status: 'archived' };
        return { entry: { action: 'draft.archive', permission: 'draft' }, draft, result: draft };
      });
    },
    async validate(by, scope, id) {
      const at = await enter(by, 'read', scope);
      const [draft, manifest, current] = [
        await find(at, id),
        await manifestOf(at),
        await store.revision(at),
      ];
      return {
        issues: build(at, manifest, 1, reviewed(draft), current?.kills).issues,
        changes: diffPolicies(current?.content ?? {}, draft.content),
        ...segmentChanges(current?.segments, draft.segments),
      };
    },
    async simulate(by, scope, id, contexts) {
      const at = await enter(by, 'simulate', scope);
      if (!Array.isArray(contexts) || contexts.length > page) throw new ControlError('invalid');
      for (const context of contexts as readonly (EvaluationContext | null)[])
        for (const name of ['subjectId', 'anonymousId', 'tenantId'] as const) {
          // Each rollout hashes the identity, so a long one multiplies the work.
          const identity: unknown = context?.[name];
          if (typeof identity === 'string' && identity.length > 256)
            throw new ControlError('invalid');
        }
      const fixed = {
        environment: at.environment,
        ...(at.tenantId === undefined ? {} : { tenantId: at.tenantId }),
      };
      const inputs = (contexts as readonly EvaluationContext[]).map((c) => ({ ...c, ...fixed }));
      const [draft, manifest, current] = [
        await find(at, id),
        await manifestOf(at),
        await store.revision(at),
      ];
      const { config } = build(
        at,
        manifest,
        (current?.revision ?? 0) + 1,
        reviewed(draft),
        current?.kills,
      );
      /** A published configuration, without policies that no longer fit the definitions. */
      const usable = <C extends Revision['config']>(where: ControlScope, published: Revision) => {
        const content = { ...published.content };
        const segments = { ...published.segments };
        const number = published.revision;
        for (;;) {
          const { config, issues } = build(
            where,
            manifest,
            number,
            reviewed({ content, segments }),
            published.kills,
          );
          const at = (path: string) => issues.some((issue) => `${issue.path}.`.startsWith(path));
          const broken = Object.keys(segments).filter((name) => at(`segments.${name}.`));
          for (const name of broken) delete segments[name];
          if (broken.length) continue;
          // The path may also be that of a longer name, so each candidate is checked alone.
          const unfit = Object.keys(content).filter(
            (key) =>
              at(`features.${key}.`) &&
              build(
                where,
                manifest,
                number,
                reviewed({ content: { [key]: content[key] }, segments }),
              ).issues.length,
          );
          if (!unfit.length) return config as C;
          for (const key of unfit) delete content[key];
        }
      };
      try {
        const { project, environment } = at;
        if (at.tenantId !== undefined) {
          // Decisions would reveal the policy of the project.
          const above = await enter(by, 'read', { project, environment });
          const base = await store.revision(above);
          const shared = base ? { config: usable<FeatureConfig>(above, base) } : {};
          const tenants = current ? [usable<TenantConfig>(at, current)] : [];
          return simulate(
            manifest,
            project,
            inputs,
            { ...shared, tenants },
            { ...shared, tenants: [config as TenantConfig] },
          );
        }
        const tenants: TenantConfig[] = [];
        for (const tenantId of new Set(inputs.map((input) => input.tenantId))) {
          if (tenantId === undefined) continue;
          // Decisions would reveal what the tenant configured.
          const tenant = await enter(by, 'read', { project, environment, tenantId });
          const found = await store.revision(tenant);
          if (found) tenants.push(usable<TenantConfig>(tenant, found));
        }
        return simulate(
          manifest,
          project,
          inputs,
          { ...(current ? { config: usable<FeatureConfig>(at, current) } : {}), tenants },
          { config: config as FeatureConfig, tenants },
        );
      } catch (error) {
        if (error instanceof FeaturesError) throw new ControlError('invalid', error.issues);
        throw error;
      }
    },
    async approve(by, scope, id, digest, note) {
      const at = await enter(by, 'approve', scope);
      if (note !== undefined) checkText(note, 2_000);
      return act(by, at, async () => {
        const old = await open(at, id);
        if (old.digest !== digest) throw new ControlError('conflict');
        if (old.authors.includes(by.id)) throw new ControlError('own-draft');
        if (old.approvals.some((approval) => approval.by === by.id))
          throw new ControlError('conflict');
        const approval = { by: by.id, atMs: now(), ...(note === undefined ? {} : { note }) };
        const draft: Draft = { ...old, approvals: [...old.approvals, approval] };
        const reason = note === undefined ? {} : { reason: note };
        return {
          entry: { action: 'draft.approve', permission: 'approve', ...reason },
          draft,
          result: draft,
        };
      });
    },
    async publish(by, scope, id, expectedRevision, reason, digest) {
      const at = await enter(by, 'publish', scope);
      checkInteger(expectedRevision);
      checkText(reason, 2_000);
      return publishDraft(by, at, id, reason, {
        revision: expectedRevision,
        ...(digest === undefined ? {} : { digest }),
      });
    },
    async schedule(by, scope, id, atMs, reason, digest) {
      const at = await enter(by, 'publish', scope);
      if (atMs !== undefined) checkInteger(atMs, 0, latest);
      checkText(reason, 2_000);
      return act(by, at, async () => {
        const old = without(await open(at, id));
        if (digest !== undefined && digest !== old.digest) throw new ControlError('conflict');
        const draft = atMs === undefined ? old : { ...old, schedule: { atMs, by: by.id, reason } };
        const action = atMs === undefined ? 'draft.unschedule' : 'draft.schedule';
        return { entry: { action, permission: 'publish', reason }, draft, result: draft };
      });
    },
    async runDue({ project, environment, tenantId }) {
      const scope = { project, environment, ...(tenantId === undefined ? {} : { tenantId }) };
      const published: Published[] = [];
      const due = (await store.drafts(scope))
        .filter(({ schedule }) => schedule && schedule.atMs <= now())
        .sort((a, b) => (a.schedule?.atMs ?? 0) - (b.schedule?.atMs ?? 0));
      for (const { id, schedule } of due) {
        if (!schedule) continue;
        const by = { id: schedule.by };
        const { reason } = schedule;
        try {
          const at = await enter(by, 'publish', scope);
          published.push(await publishDraft(by, at, id, reason, { schedule }));
        } catch (error) {
          if (!(error instanceof ControlError)) throw error;
          // Try again at the next run.
          if (error instanceof Temporary) continue;
          try {
            await act(by, scope, async () => {
              const draft = await open(scope, id);
              if (canonicalJson(draft.schedule ?? null) !== canonicalJson(schedule))
                throw new ControlError('conflict');
              return {
                entry: { action: 'publish', permission: 'publish', reason, outcome: 'failed' },
                draft: without(draft),
                result: undefined,
              };
            });
          } catch (later) {
            // Someone published, changed or closed the draft meanwhile.
            if (!(later instanceof ControlError)) throw later;
          }
        }
      }
      return published;
    },
    async rollback(by, scope, to, expectedRevision, reason) {
      const at = await enter(by, 'rollback', scope);
      checkInteger(to, 1);
      checkInteger(expectedRevision);
      checkText(reason, 2_000);
      const manifest = await manifestOf(at);
      return act<Published>(by, at, async (current) => {
        const target = await store.revision(at, to);
        if (!target || !current) throw new ControlError('not-found');
        if (current.revision !== expectedRevision) throw new ControlError('conflict');
        const number = current.revision + 1;
        const { kills } = current;
        const content = reviewed(target);
        const { config, issues } = build(at, manifest, number, content, kills, to);
        if (issues.length) throw new ControlError('invalid', issues);
        const revision = { revision: number, contentRevision: number, ...content, kills, config };
        return {
          entry: { action: 'rollback', permission: 'rollback', reason, rollbackOf: to },
          revision,
          result: { revision, issues },
        };
      });
    },
    async emergency(by, scope, { feature, killed, reason, untilMs }) {
      const at = await enter(by, 'emergency', scope);
      checkText(feature);
      checkText(reason, 2_000);
      if (typeof killed !== 'boolean') throw new ControlError('invalid');
      const manifest = await manifestOf(at);
      if (untilMs !== undefined) {
        checkInteger(untilMs, now() + 1, latest);
        if (!killed || at.tenantId !== undefined) throw new ControlError('invalid');
      }
      if (killed) {
        if (!Object.hasOwn(manifest.features, feature)) throw new ControlError('not-found');
        if (at.tenantId !== undefined && !manifest.features[feature]?.authority?.tenant)
          throw new ControlError('invalid', [{ path: `features.${feature}`, code: 'authority' }]);
      }
      const change = async (current: Revision | undefined): Promise<Step<Published>> => {
        const { [feature]: _old, ...rest } = current?.kills ?? {};
        if (!killed && !Object.hasOwn(current?.kills ?? {}, feature))
          throw new ControlError('not-found');
        const kills = killed
          ? { ...rest, [feature]: untilMs === undefined ? {} : { untilMs } }
          : rest;
        const number = (current?.revision ?? 0) + 1;
        const content = reviewed(current ?? { content: {} });
        const { config, issues } = build(at, manifest, number, content, kills);
        const contentRevision = current?.contentRevision ?? 0;
        const revision = { revision: number, contentRevision, ...content, kills, config };
        const action = killed ? 'emergency.kill' : 'emergency.restore';
        return {
          entry: { action, permission: 'emergency', reason, feature },
          revision,
          result: { revision, issues },
        };
      };
      return act(by, at, change, true);
    },
    async report(by, scope, { client, state, revision }) {
      const at = await enter(by, 'report', scope);
      await manifestOf(at);
      checkText(client);
      if (!reportStates.includes(state)) throw new ControlError('invalid');
      if (revision !== undefined) checkInteger(revision, 1);
      await store.report(at, {
        client,
        state,
        ...(revision === undefined ? {} : { revision }),
        atMs: now(),
      });
    },
    async propagation(by, scope, periodMs = 300_000) {
      const at = await enter(by, 'read', scope);
      checkInteger(periodMs, 1);
      const newest = await store.revision(at);
      const reports = await store.reports(at, now() - periodMs);
      const count = (names: string[]) => {
        const totals = new Map<string, number>();
        for (const name of names) totals.set(name, (totals.get(name) ?? 0) + 1);
        return Object.fromEntries(totals);
      };
      const publishedAtMs = newest?.config.issuedAtMs;
      return {
        revision: newest?.revision ?? 0,
        ...(publishedAtMs === undefined ? {} : { publishedAtMs }),
        clients: reports.length,
        current: newest ? reports.filter(({ revision }) => revision === newest.revision).length : 0,
        states: count(reports.map(({ state }) => state)),
        revisions: count(reports.map(({ revision }) => String(revision ?? 'none'))),
      };
    },
  };
  return Object.freeze(plane);
}
