import { readJsonBody } from './json-body.js';
import { parseRouteUrl, reject, serializeRouteUrl } from './url.js';

/** Portable application-approved data. Rich values require an explicit application codec. */
export type TransferValue =
  | null
  | boolean
  | string
  | number
  | readonly TransferValue[]
  | { readonly [key: string]: TransferValue };

/** The explicitly selected portable data for one matched route. */
export interface TransferredRoute {
  /** Full root/placement/business identity computed by the server matcher. */
  readonly instanceKey: string;
  /** Data fields selected for delivery to this client. */
  readonly data: Readonly<Record<string, TransferValue>>;
}

/** Versioned immutable snapshot sent by a guarded route request or an initial document. */
export interface RouteTransfer {
  /** Wire format revision. */
  readonly protocol: 1;
  /** Opaque deployment or manifest generation that must also be active on the client. */
  readonly generation: string;
  /** Logical router root shared by the server and client for this application. */
  readonly rootId: string;
  /** Canonical document path and query. HTTP does not convey fragments. */
  readonly href: string;
  /** Portable data in the server's complete recognized match order. */
  readonly routes: readonly TransferredRoute[];
}

function record(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function cloneTransfer(input: unknown): unknown {
  let nodes = 0,
    characters = 0;
  function copy(value: unknown, depth: number): TransferValue {
    if (++nodes > 16384 || depth > 32) reject('transfer-limit');
    if (value === null || typeof value === 'boolean') return value;
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string') {
      characters += value.length;
      if (characters > 1_048_576) reject('transfer-limit');
      return value;
    }
    if (Array.isArray(value)) {
      if (value.length > 16384) reject('transfer-limit');
      const parts: TransferValue[] = [];
      for (let i = 0; i < value.length; i++) {
        const item = Object.getOwnPropertyDescriptor(value, i);
        if (!item || !('value' in item)) reject('invalid-transfer');
        parts.push(copy(item.value, depth + 1));
      }
      return Object.freeze(parts);
    }
    if (!record(value)) reject('invalid-transfer');
    const fields: Record<string, TransferValue> = Object.create(null);
    for (const key of Object.keys(value)) {
      characters += key.length;
      if (characters > 1_048_576) reject('transfer-limit');
      if (['__proto__', 'constructor', 'prototype'].includes(key)) reject('invalid-transfer-key');
      const item = Object.getOwnPropertyDescriptor(value, key);
      if (!item || !('value' in item)) reject('invalid-transfer');
      fields[key] = copy(item.value, depth + 1);
    }
    return Object.freeze(fields);
  }
  return copy(input, 0);
}

/** Validate and freeze a decoded transfer envelope before using it for browser state.
 * @param input - Unknown structured data, normally decoded from JSON.
 * @returns An immutable snapshot containing only supported scalar, array and plain-record values.
 */
export function readRouteTransfer(input: unknown): RouteTransfer {
  const value = cloneTransfer(input);
  if (
    !record(value) ||
    value.protocol !== 1 ||
    typeof value.generation !== 'string' ||
    !value.generation ||
    typeof value.rootId !== 'string' ||
    !value.rootId ||
    typeof value.href !== 'string' ||
    !Array.isArray(value.routes)
  )
    reject('invalid-transfer');
  const url = parseRouteUrl(value.href);
  if (url.fragment || serializeRouteUrl(url) !== value.href) reject('invalid-transfer-url');
  const keys = new Set<string>();
  for (const row of value.routes) {
    if (
      !record(row) ||
      typeof row.instanceKey !== 'string' ||
      !row.instanceKey ||
      keys.has(row.instanceKey) ||
      !record(row.data)
    )
      reject('invalid-transfer-route');
    keys.add(row.instanceKey);
  }
  return value as unknown as RouteTransfer;
}

/**
 * Serialize a validated transfer for an inline script element.
 * The route href and instance keys carry URL text, so `<`, `>`, `&` and the two Unicode line
 * separators are written as escapes. The result parses with `JSON.parse` to the same value.
 * @param transfer - Transfer returned by `prepareRouteDocument`.
 * @returns JSON that cannot close a script element or start an HTML comment.
 */
export function serializeRouteTransfer(transfer: RouteTransfer): string {
  return JSON.stringify(transfer).replace(
    /[<>&\u2028\u2029]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}

/** Structured result of an independently guarded data request. */
export type RouteDataResponse =
  | { readonly status: 'data'; readonly transfer: RouteTransfer }
  | { readonly status: 'denied' | 'route-match-conflict' }
  | { readonly status: 'redirect'; readonly href: string };

/** Load an approved transfer for one candidate without publishing it. */
export type RouteDataLoader = (
  plan: import('./model.js').RoutePlan<readonly import('./model.js').RouteDefinition[]>,
  abortSignal: AbortSignal,
) => Promise<RouteDataResponse>;

/** Optional recovery policy for a route data loader. */
export interface RouteDataLoaderOptions {
  /** Called at most once per loader when the server reports a different deployment generation.
   * The navigation still settles as `route-match-conflict` and keeps its committed route and drafts;
   * the host decides explicitly how to recover, for example by saving drafts before a document load.
   */
  readonly onStaleGeneration?: () => void;
}

/** Construct the matching POST transport for subsequent guarded client navigation.
 * @param endpoint - Same-origin data endpoint in a browser, or an absolute test/server endpoint.
 * @param generation - Current route manifest and data contract generation.
 * @param transport - Fetch implementation, defaulting to the host fetch.
 * @param recovery - Optional one-time stale-generation notification.
 * @returns An abort-aware data loader that validates the response and reports conflicts explicitly.
 * A network or HTTP failure rejects with `RouteError('request-failed')`, distinct from a
 * `cancelled` navigation outcome.
 */
export function createRouteDataLoader(
  endpoint: string,
  generation: string,
  transport: (url: string, init: RequestInit) => Promise<Response> = fetch,
  recovery: RouteDataLoaderOptions = {},
): RouteDataLoader {
  let recovered = false;
  function stale(): RouteDataResponse {
    if (!recovered) {
      recovered = true;
      recovery.onStaleGeneration?.();
    }
    return { status: 'route-match-conflict' };
  }
  return async (plan, abortSignal) => {
    const href = serializeRouteUrl({ ...plan.url, fragment: null });
    let response: Response;
    try {
      response = await transport(endpoint, {
        method: 'POST',
        redirect: 'error',
        credentials: 'same-origin',
        signal: abortSignal,
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          protocol: 1,
          generation,
          rootId: plan.rootId,
          href,
          instanceKeys: plan.matches.map((row) => row.instanceKey),
        }),
      });
    } catch (error) {
      if (abortSignal.aborted) throw error;
      reject('request-failed', 'network');
    }
    if (response.status === 403) return { status: 'denied' };
    if (response.status === 409) {
      const body = await readJsonBody(response, 4096).catch(() => undefined);
      return record(body) && body.status === 'stale-generation'
        ? stale()
        : { status: 'route-match-conflict' };
    }
    if (!response.ok) reject('request-failed', `HTTP ${response.status}`);
    if (
      response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !==
      'application/json'
    )
      reject('invalid-data-response');
    const payload: unknown = await readJsonBody(response, 4_194_304);
    if (!record(payload)) reject('invalid-data-response');
    if (payload.status === 'redirect' && typeof payload.href === 'string')
      return { status: 'redirect', href: serializeRouteUrl(parseRouteUrl(payload.href)) };
    if (payload.status !== 'data') reject('invalid-data-response');
    const transfer = readRouteTransfer(payload.transfer);
    if (transfer.generation !== generation) return stale();
    return { status: 'data', transfer };
  };
}
