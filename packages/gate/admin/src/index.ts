import type { EvaluationContext, FeatureManifest, Issue, SegmentMap } from '@joinbud/gate';
import type {
  DecisionChange,
  PolicyChange,
  PolicyMap,
  SegmentChange,
} from '@joinbud/gate/analysis';
import type {
  AuditEntry,
  AuditVerification,
  ClientReport,
  ControlPlane,
  ControlScope,
  Draft,
  DraftAbout,
  Propagation,
  Published,
  Revision,
} from '@joinbud/gate-server/control';

/** Refusal by the control plane, or an answer that did not come from it. */
export class AdminError extends Error {
  /** HTTP status. 0 when the client refused to send the request. */
  readonly status: number;
  /**
   * Stable machine-readable cause: a `ControlErrorCode`, or a cause of the handler such as
   * `unauthenticated`. `invalid-path` means that a scope part or an identifier cannot be sent in
   * a URL, and `unexpected` that the answer was not the control plane's.
   */
  readonly code: string;
  /** Problems found in policies. */
  readonly issues: readonly Issue[];
  /**
   * @param status - HTTP status, or 0.
   * @param code - Cause.
   * @param issues - Problems found in policies.
   */
  constructor(status: number, code: string, issues: readonly Issue[] = []) {
    super(`Control plane: ${code} (${status})`);
    this.name = 'AdminError';
    this.status = status;
    this.code = code;
    this.issues = issues;
  }
}

/** Settings of {@link createAdminClient}. */
export interface AdminClientOptions {
  /** Address of the handler, up to `/projects`. */
  readonly baseUrl: string;
  /** Project, environment and, if any, tenant to work on. */
  readonly scope: ControlScope;
  /**
   * Sends a request. Pass your own function to add authentication or a timeout. Default is the
   * global `fetch`.
   * @param url - Address.
   * @param init - Method, headers and body.
   * @returns The response.
   */
  readonly fetch?: (url: string, init: RequestInit) => Promise<Response>;
}

/**
 * The control plane of one scope, over HTTP. Every method throws {@link AdminError} when the
 * control plane refuses, and whatever `fetch` throws when it cannot be reached. Nothing is sent
 * twice: after a lost connection, read the state before you repeat a change.
 */
export interface AdminClient {
  /** Scope of every request. */
  readonly scope: ControlScope;
  /** Definitions of the scope. */
  manifest(): Promise<FeatureManifest>;
  /** Newest configuration. */
  config(): Promise<Revision['config']>;
  /** Newest configuration without the policies clients must not see. */
  clientConfig(): Promise<Revision['config']>;
  /**
   * List revisions, newest first.
   * @param before - Only revisions older than this one.
   * @returns At most 100 revisions.
   */
  revisions(before?: number): Promise<readonly Revision[]>;
  /**
   * Read one revision.
   * @param revision - Its number.
   * @returns The revision.
   */
  revision(revision: number): Promise<Revision>;
  /**
   * List audit entries, oldest first.
   * @param after - Only entries with a larger `seq`. Without it, the newest entries.
   * @returns At most 100 entries.
   */
  audit(after?: number): Promise<readonly AuditEntry[]>;
  /** Recompute the audit chain. */
  verifyAudit(): Promise<AuditVerification>;
  /**
   * Summarize what clients reported.
   * @param periodMs - Length of the period that ends now. The server has a default.
   * @returns How far the newest revision has spread.
   */
  propagation(periodMs?: number): Promise<Propagation>;
  /** Open drafts. */
  drafts(): Promise<readonly Draft[]>;
  /**
   * Propose the complete policies of the next revision.
   * @param features - Policies by feature.
   * @param base - `contentRevision` of the revision they were made from, 0 for none. If newer
   * content was published since, the server refuses with `conflict`. Without it, the draft would
   * undo that content.
   * @param about - Title and description.
   * @param segments - Segments by name. Without them, those in effect stay.
   * @returns The new draft.
   */
  createDraft(
    features: PolicyMap,
    base?: number,
    about?: DraftAbout,
    segments?: SegmentMap,
  ): Promise<Draft>;
  /**
   * Read one draft.
   * @param id - Draft.
   * @returns The draft.
   */
  draft(id: string): Promise<Draft>;
  /**
   * Replace the content of a draft. Removes its approvals and its schedule.
   * @param id - Draft.
   * @param digest - Digest of the content you saw.
   * @param features - Complete new policies.
   * @param base - As for {@link AdminClient.createDraft}.
   * @param about - Title and description. A missing one stays, and an empty one is removed.
   * @param segments - Segments by name. Without them, those of the draft stay.
   * @returns The changed draft.
   */
  updateDraft(
    id: string,
    digest: string,
    features: PolicyMap,
    base?: number,
    about?: DraftAbout,
    segments?: SegmentMap,
  ): Promise<Draft>;
  /**
   * Check a draft against the current definitions and compare it with the newest content.
   * @param id - Draft.
   * @returns Problems and differences.
   */
  validate(id: string): Promise<{
    readonly issues: readonly Issue[];
    readonly changes: readonly PolicyChange[];
    readonly segmentChanges?: readonly SegmentChange[];
  }>;
  /**
   * Show which decisions a draft would change.
   * @param id - Draft.
   * @param contexts - At most 100 contexts. The server sets their environment, and their tenant
   * in a tenant scope.
   * @returns The decisions that differ.
   */
  simulate(id: string, contexts: readonly EvaluationContext[]): Promise<readonly DecisionChange[]>;
  /**
   * Approve exactly the content that was reviewed.
   * @param id - Draft.
   * @param digest - Digest of the reviewed content.
   * @param note - Note for the audit log.
   * @returns The approved draft.
   */
  approve(id: string, digest: string, note?: string): Promise<Draft>;
  /**
   * Publish an approved draft.
   * @param id - Draft.
   * @param expectedRevision - Newest revision you know. 0 means none.
   * @param reason - Reason for the audit log.
   * @param digest - Digest of the content you saw. Without it, other content that was approved in
   * the meantime is published.
   * @returns The new revision.
   */
  publish(
    id: string,
    expectedRevision: number,
    reason: string,
    digest?: string,
  ): Promise<Published>;
  /**
   * Publish an approved draft later, or cancel that.
   * @param id - Draft.
   * @param atMs - Time in Unix milliseconds, or undefined to cancel.
   * @param reason - Reason for the audit log.
   * @param digest - Digest of the content you saw. Without it, other content that is approved
   * later is published.
   * @returns The changed draft.
   */
  schedule(id: string, atMs: number | undefined, reason: string, digest?: string): Promise<Draft>;
  /**
   * Close a draft without publishing it.
   * @param id - Draft.
   * @returns The closed draft.
   */
  archiveDraft(id: string): Promise<Draft>;
  /**
   * Publish the content of an earlier revision again. Kill switches stay as they are.
   * @param to - Revision to restore.
   * @param expectedRevision - Newest revision you know.
   * @param reason - Reason for the audit log.
   * @returns The new revision.
   */
  rollback(to: number, expectedRevision: number, reason: string): Promise<Published>;
  /**
   * Switch a feature off at once, or lift that again.
   * @param action - Feature, direction and reason.
   * @returns The new revision.
   */
  emergency(action: Parameters<ControlPlane['emergency']>[2]): Promise<Published>;
  /**
   * Tell the control plane which revision a client has.
   * @param report - State of the client.
   */
  report(report: Omit<ClientReport, 'atMs'>): Promise<void>;
}

/** Make one path segment of any text, or refuse text that a URL cannot carry. */
function segment(text: string): string {
  // URL parsing resolves "." and ".." even when they are percent-encoded, which would address
  // another scope. An empty segment may be dropped on the way.
  if (!text || text === '.' || text === '..' || /\p{Surrogate}/u.test(text))
    throw new AdminError(0, 'invalid-path');
  return encodeURIComponent(text);
}

/**
 * Create a client for one scope of a control plane that `createFeaturesHandler` offers.
 * @param options - Address, scope and transport.
 * @returns The client. It keeps no state.
 * @throws {@link AdminError} with code `invalid-path` when a part of the scope is empty, `.`,
 * `..` or not valid Unicode.
 */
export function createAdminClient(options: AdminClientOptions): AdminClient {
  const { fetch = globalThis.fetch } = options;
  // A copy, because the address below does not follow later changes either.
  const scope = Object.freeze({ ...options.scope });
  const { project, environment, tenantId } = scope;
  const root = [
    `${options.baseUrl.replace(/\/+$/, '')}/projects/${segment(project)}`,
    `environments/${segment(environment)}`,
    ...(tenantId === undefined ? [] : [`tenants/${segment(tenantId)}`]),
  ].join('/');

  async function send<T>(method: string, path: string, body?: object): Promise<T> {
    const response = await fetch(`${root}/${path}`, {
      method,
      headers: {
        accept: 'application/json',
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const { status } = response;
    if (status === 204) return undefined as T;
    const text = await response.text();
    let answer: unknown;
    try {
      answer = JSON.parse(text);
    } catch {
      // For example the error page of a proxy, or a sign-in page.
      throw new AdminError(status, 'unexpected');
    }
    if (response.ok) return answer as T;
    const error = (answer as { error?: { code?: unknown; issues?: readonly Issue[] } } | null)
      ?.error;
    if (typeof error?.code !== 'string') throw new AdminError(status, 'unexpected');
    throw new AdminError(status, error.code, Array.isArray(error.issues) ? error.issues : []);
  }
  const get = <T>(path: string) => send<T>('GET', path);
  const post = <T>(path: string, body: object = {}) => send<T>('POST', path, body);
  const query = (name: string, value?: number) => (value === undefined ? '' : `?${name}=${value}`);

  // Async, so that an identifier that is refused rejects like any other failure.
  return Object.freeze<AdminClient>({
    scope,
    manifest: async () => get('manifest'),
    config: async () => get('config'),
    clientConfig: async () => get('client-config'),
    revisions: async (before) => get(`revisions${query('before', before)}`),
    revision: async (revision) => get(`revisions/${segment(String(revision))}`),
    audit: async (after) => get(`audit${query('after', after)}`),
    verifyAudit: async () => get('audit/verification'),
    propagation: async (periodMs) => get(`propagation${query('periodMs', periodMs)}`),
    drafts: async () => get('drafts'),
    createDraft: async (features, base, about, segments) =>
      post('drafts', { ...about, features, base, segments }),
    draft: async (id) => get(`drafts/${segment(id)}`),
    updateDraft: async (id, digest, features, base, about, segments) =>
      send('PUT', `drafts/${segment(id)}`, { ...about, digest, features, base, segments }),
    validate: async (id) => post(`drafts/${segment(id)}/validate`),
    simulate: async (id, contexts) => post(`drafts/${segment(id)}/simulate`, { contexts }),
    approve: async (id, digest, note) => post(`drafts/${segment(id)}/approve`, { digest, note }),
    publish: async (id, expectedRevision, reason, digest) =>
      post(`drafts/${segment(id)}/publish`, { expectedRevision, reason, digest }),
    schedule: async (id, atMs, reason, digest) =>
      post(`drafts/${segment(id)}/schedule`, { atMs, reason, digest }),
    archiveDraft: async (id) => post(`drafts/${segment(id)}/archive`),
    rollback: async (to, expectedRevision, reason) =>
      post('rollback', { to, expectedRevision, reason }),
    emergency: async (action) => post('emergency', action),
    report: async (report) => post('reports', report),
  });
}
