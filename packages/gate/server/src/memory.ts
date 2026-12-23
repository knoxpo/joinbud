import type {
  AuditEntry,
  ClientReport,
  ControlScope,
  ControlStore,
  Draft,
  Revision,
} from './control.ts';

interface Stream {
  readonly audit: AuditEntry[];
  readonly revisions: Revision[];
  readonly drafts: Map<string, Draft>;
  readonly reports: Map<string, ClientReport>;
}

function freeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const item of Object.values(value)) freeze(item);
  }
  return value;
}
const copy = <T>(value: T): T => freeze(JSON.parse(JSON.stringify(value)));

/**
 * Keep everything in memory, for tests, local development and as a model for a database
 * adapter. Everything is lost when the process ends, including the audit log.
 * @param maxClients - Client reports kept in each scope. The oldest is forgotten first.
 * @returns An empty store.
 */
export function memoryControlStore(maxClients = 10_000): ControlStore {
  const streams = new Map<string, Stream>();
  const create = (): Stream => ({
    audit: [],
    revisions: [],
    drafts: new Map(),
    reports: new Map(),
  });
  // JSON keeps the parts apart, whatever characters they contain.
  const keyOf = ({ project, environment, tenantId }: ControlScope) =>
    JSON.stringify([project, environment, tenantId ?? null]);
  const read = (scope: ControlScope) => streams.get(keyOf(scope)) ?? create();
  const write = (scope: ControlScope) => {
    const key = keyOf(scope);
    const stream = streams.get(key) ?? create();
    streams.set(key, stream);
    return stream;
  };
  return {
    last: async (scope) => read(scope).audit.at(-1),
    audit: async (scope, seq, limit) => read(scope).audit.slice(seq, seq + limit),
    async revision(scope, revision) {
      const { revisions } = read(scope);
      return revision === undefined ? revisions.at(-1) : revisions[revision - 1];
    },
    async revisions(scope, before, limit) {
      const { revisions } = read(scope);
      const end = Math.max(0, Math.min(before - 1, revisions.length));
      return revisions.slice(Math.max(0, end - limit), end).reverse();
    },
    draft: async (scope, id) => read(scope).drafts.get(id),
    drafts: async (scope) =>
      [...read(scope).drafts.values()].filter(({ status }) => status === 'open'),
    async commit(scope, { audit, revision, draft }) {
      // No await below: nothing can come between the check and the writes.
      const stream = write(scope);
      if (audit.seq !== stream.audit.length + 1) return false;
      const parts = copy({ audit, revision, draft });
      stream.audit.push(parts.audit);
      if (parts.revision) stream.revisions.push(parts.revision);
      if (parts.draft) stream.drafts.set(parts.draft.id, parts.draft);
      return true;
    },
    async report(scope, report) {
      const { reports } = write(scope);
      reports.delete(report.client);
      reports.set(report.client, copy(report));
      const [oldest] = reports.keys();
      if (reports.size > maxClients && oldest !== undefined) reports.delete(oldest);
    },
    reports: async (scope, sinceMs) =>
      [...read(scope).reports.values()].filter(({ atMs }) => atMs >= sinceMs),
  };
}
