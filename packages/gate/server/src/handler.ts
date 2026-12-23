import type { Issue } from '@joinbud/gate';
import { parseJson } from '@joinbud/gate/schema';
import {
  ControlError,
  type ControlErrorCode,
  type ControlPlane,
  type ControlScope,
  type Principal,
} from './control.ts';
import { hashOf } from './hash.ts';

/**
 * Settings of {@link createFeaturesHandler}.
 * @typeParam Req - Request type of the host.
 */
export interface HandlerOptions<Req extends Request = Request> {
  /** Control plane to offer. */
  readonly control: ControlPlane;
  /**
   * Identify the caller from the request. Return null for an unknown caller. If callers sign
   * in with cookies, also check the `Origin` header here.
   */
  readonly authenticate: (request: Req) => Principal | null | Promise<Principal | null>;
  /** Path before `/projects`. Default empty. */
  readonly basePath?: string;
  /** Largest accepted body. Default 1 MiB. */
  readonly maxBodyBytes?: number;
  /** Receives failures that are answered with status 500. */
  readonly onError?: (error: unknown) => void;
}

const statuses: Record<ControlErrorCode, number> = {
  denied: 403,
  'not-found': 404,
  invalid: 422,
  conflict: 409,
  'approval-required': 409,
  'own-draft': 403,
  limit: 409,
};

class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly issues: readonly Issue[];
  constructor(status: number, code: string, issues: readonly Issue[] = []) {
    super(code);
    this.status = status;
    this.code = code;
    this.issues = issues;
  }
}

interface Call {
  readonly control: ControlPlane;
  readonly by: Principal;
  readonly scope: ControlScope;
  /** Path parameter: a draft or a revision. */
  readonly id: string;
  /** Validated by the control plane, like every other argument. */
  // biome-ignore lint/suspicious/noExplicitAny: the control plane checks each field.
  readonly body: any;
  readonly query: (name: string) => number | undefined;
}

/**
 * Every route below a scope. `:id` stands for one path segment.
 * @internal
 */
export const routes: Readonly<Record<string, (call: Call) => Promise<unknown>>> = {
  'GET manifest': ({ control, by, scope }) => control.manifest(by, scope),
  'GET config': async ({ control, by, scope }) => (await control.revision(by, scope)).config,
  'GET client-config': ({ control, by, scope }) => control.client(by, scope),
  'GET revisions': ({ control, by, scope, query }) => control.revisions(by, scope, query('before')),
  'GET revisions/:id': ({ control, by, scope, id }) => control.revision(by, scope, Number(id)),
  'GET audit': ({ control, by, scope, query }) => control.audit(by, scope, query('after')),
  'GET audit/verification': ({ control, by, scope }) => control.verifyAudit(by, scope),
  'GET propagation': ({ control, by, scope, query }) =>
    control.propagation(by, scope, query('periodMs')),
  'GET drafts': ({ control, by, scope }) => control.drafts(by, scope),
  'POST drafts': ({ control, by, scope, body: { features, base, segments, ...about } }) =>
    control.createDraft(by, scope, features, base, about, segments),
  'GET drafts/:id': ({ control, by, scope, id }) => control.draft(by, scope, id),
  'PUT drafts/:id': ({
    control,
    by,
    scope,
    id,
    body: { digest, features, base, segments, ...about },
  }) => control.updateDraft(by, scope, id, digest, features, base, about, segments),
  'POST drafts/:id/validate': ({ control, by, scope, id }) => control.validate(by, scope, id),
  'POST drafts/:id/simulate': ({ control, by, scope, id, body }) =>
    control.simulate(by, scope, id, body.contexts),
  'POST drafts/:id/approve': ({ control, by, scope, id, body }) =>
    control.approve(by, scope, id, body.digest, body.note),
  'POST drafts/:id/publish': ({ control, by, scope, id, body }) =>
    control.publish(by, scope, id, body.expectedRevision, body.reason, body.digest),
  'POST drafts/:id/schedule': ({ control, by, scope, id, body }) =>
    control.schedule(by, scope, id, body.atMs, body.reason, body.digest),
  'POST drafts/:id/archive': ({ control, by, scope, id }) => control.archiveDraft(by, scope, id),
  'POST rollback': ({ control, by, scope, body }) =>
    control.rollback(by, scope, body.to, body.expectedRevision, body.reason),
  'POST emergency': ({ control, by, scope, body }) => control.emergency(by, scope, body),
  'POST reports': ({ control, by, scope, body }) => control.report(by, scope, body),
};

function locate(url: string, basePath: string) {
  const { pathname } = new URL(url);
  if (!pathname.startsWith(`${basePath}/`)) return undefined;
  let parts: string[];
  try {
    // Split before decoding, so that an encoded slash stays inside its segment.
    parts = pathname
      .slice(basePath.length + 1)
      .split('/')
      .map(decodeURIComponent);
  } catch {
    throw new HttpError(400, 'invalid-path');
  }
  const [projects, project = '', environments, environment = '', ...rest] = parts;
  if (projects !== 'projects' || environments !== 'environments') return undefined;
  const scope = { project, environment };
  if (rest[0] !== 'tenants') return { scope, rest };
  return { scope: { ...scope, tenantId: rest[1] ?? '' }, rest: rest.slice(2) };
}

async function readBody(request: Request, limit: number): Promise<unknown> {
  // Browsers cannot send this type to another origin without asking first.
  const type = request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
  if (type !== 'application/json') throw new HttpError(415, 'unsupported-media-type');
  if (Number(request.headers.get('content-length')) > limit) throw new HttpError(413, 'too-large');
  const reader = request.body?.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  let text = '';
  try {
    for (let part = await reader?.read(); part && !part.done; part = await reader?.read()) {
      size += part.value.length;
      if (size > limit) {
        void reader?.cancel().catch(() => {});
        throw new HttpError(413, 'too-large');
      }
      text += decoder.decode(part.value, { stream: true });
    }
    text += decoder.decode();
  } catch (error) {
    throw error instanceof HttpError ? error : new HttpError(400, 'invalid-json');
  }
  const parsed = parseJson(text);
  if (!parsed.ok) throw new HttpError(400, 'invalid-json', parsed.issues);
  const { value } = parsed;
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new HttpError(400, 'invalid-json');
  return value;
}

/**
 * Offer a control plane over HTTP, for any server that uses web `Request` and `Response`.
 * The scope comes from the URL and the caller from `authenticate`, never from a body.
 * @typeParam Req - Request type of the host.
 * @param options - Control plane and authentication.
 * @returns A function that answers one request. It never rejects.
 */
export function createFeaturesHandler<Req extends Request = Request>(
  options: HandlerOptions<Req>,
): (request: Req) => Promise<Response> {
  const { control, authenticate, basePath = '', maxBodyBytes = 1_048_576, onError } = options;

  const answer = (status: number, body?: unknown, headers: Record<string, string> = {}) =>
    new Response(body === undefined ? null : JSON.stringify(body), {
      status,
      headers: {
        // Answers depend on the caller, so nothing shared may keep them.
        'cache-control': 'private, no-cache',
        vary: 'authorization, cookie',
        'x-content-type-options': 'nosniff',
        ...(body === undefined ? {} : { 'content-type': 'application/json; charset=utf-8' }),
        ...headers,
      },
    });

  return async (request) => {
    try {
      const by = await authenticate(request);
      if (!by) throw new HttpError(401, 'unauthenticated');
      const place = locate(request.url, basePath);
      if (!place) throw new HttpError(404, 'not-found');
      const { scope, rest } = place;
      const [first = '', id = '', ...more] = rest;
      const exact = `${request.method} ${rest.join('/')}`;
      const general = `${request.method} ${[first, ':id', ...more].join('/')}`;
      const name = rest.length < 3 && Object.hasOwn(routes, exact) ? exact : general;
      const route = Object.hasOwn(routes, name) ? routes[name] : undefined;
      if (!route) throw new HttpError(404, 'not-found');
      const { searchParams } = new URL(request.url);
      const result = await route({
        control,
        by,
        scope,
        id,
        body: request.method === 'GET' ? undefined : await readBody(request, maxBodyBytes),
        query: (key) => {
          const value = searchParams.get(key);
          return value === null ? undefined : Number(value || Number.NaN);
        },
      });
      if (result === undefined) return answer(204);
      if (first !== 'config' && first !== 'client-config') return answer(200, result);
      // What clients see also depends on the current definitions, so the revision is not enough.
      const etag =
        first === 'config'
          ? `"${(result as { revision: number }).revision}"`
          : `"${await hashOf(result)}"`;
      const known = request.headers.get('if-none-match')?.split(',') ?? [];
      return known.some((tag) => tag.trim().replace(/^W\//, '') === etag)
        ? answer(304, undefined, { etag })
        : answer(200, result, { etag });
    } catch (error) {
      if (error instanceof HttpError || error instanceof ControlError) {
        const { code, issues } = error;
        const status = error instanceof HttpError ? error.status : statuses[error.code];
        // Each path can repeat long names of the request.
        const brief = issues.map((issue) => ({ ...issue, path: issue.path.slice(0, 512) }));
        return answer(status, { error: { code, ...(brief.length ? { issues: brief } : {}) } });
      }
      try {
        void Promise.resolve(onError?.(error)).catch(() => {});
      } catch {
        // The caller still needs an answer.
      }
      return answer(500, { error: { code: 'internal' } });
    }
  };
}
