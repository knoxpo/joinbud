import { createInjector, type Provider } from '@joinbud/di';
import { readJsonBody } from './json-body.js';
import type { RouteDefinition, RouteMatcher } from './model.js';
import { createNavigation } from './navigation.js';
import type { ActiveRoute, Navigation, NavigationSnapshot } from './policy.js';
import { type RouteTransfer, readRouteTransfer, type TransferValue } from './transfer.js';
import { parseRouteUrl, RouteError, serializeRouteUrl } from './url.js';

/** Configure guarded server requests without importing server providers into the client module graph. */
export interface RouteServerOptions {
  /** Generation of the saved route definitions, data schema and transfer contract. */
  readonly generation: string;
  /** Select request-local providers using trusted server authentication and request context. */
  readonly providers?: (request: Request) => readonly Provider[] | Promise<readonly Provider[]>;
  /** Explicitly select safe data for this client. Omission transfers an empty data record. */
  readonly selectData?: (frame: ActiveRoute) => Readonly<Record<string, TransferValue>>;
  /** Public origin of this application, such as `https://shop.example`. Set it when a proxy
   * terminates TLS and the host builds `request.url` with an internal scheme or host; data
   * requests compare their Origin header with it. Defaults to the origin of `request.url`. */
  readonly origin?: string;
  /** Receive errors thrown by request-owned cleanup after the response. Logged when omitted. */
  readonly onError?: (error: unknown) => void;
}

/** An authorized document request held open through the host's rendering/streaming lifecycle.
 * @typeParam Routes - Server route declarations.
 */
export interface PreparedDocument<Routes extends readonly RouteDefinition[]> {
  /** Controller for rendering the accepted request through the same route provider as the client. */
  readonly navigation: Navigation<Routes>;
  /** Recognized plan with request-owned injectors for server rendering. */
  readonly snapshot: NavigationSnapshot<Routes>;
  /** Validated application-selected data for matching hydration. */
  readonly transfer: RouteTransfer;
  /** Release after rendering or streaming completes, errors or aborts. Idempotent. */
  close(): void;
}

function json(body: unknown, status: number) {
  return Response.json(body, {
    status,
    headers: { 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' },
  });
}
function configError(error: unknown) {
  if (!(error instanceof RouteError)) return json({ error: 'request-failed' }, 500);
  if (error.code === 'client-entry-requires-boundary') return json({ error: error.code }, 500);
  if (['unmatched-primary', 'unmatched-outlet', 'record-not-found'].includes(error.code))
    return json({ error: 'not-found' }, 404);
  if (
    [
      'invalid-query',
      'invalid-character',
      'invalid-escape',
      'invalid-utf8',
      'invalid-outlet-record',
      'duplicate-outlet',
      'dot-segment',
      'empty-path-segment',
      'empty-query-key',
      'empty-query-field',
      'root-relative-required',
      'inactive-owner',
      'unknown-outlet',
      'unknown-query-key',
      'missing-required-outlet',
      'url-too-long',
      'outlet-too-deep',
    ].includes(error.code)
  )
    return json({ error: error.code }, 400);
  return json({ error: 'request-failed' }, 500);
}

interface Expected {
  rootId: string;
  generation: string;
  keys: readonly string[];
}
async function prepare<Routes extends readonly RouteDefinition[]>(
  request: Request,
  href: string,
  matcher: RouteMatcher<Routes>,
  options: RouteServerOptions,
  expected?: Expected,
): Promise<PreparedDocument<Routes> | Response> {
  if (request.signal.aborted) return json({ status: 'cancelled' }, 408);
  if (!options.generation) return json({ error: 'missing-server-generation' }, 500);
  const root = createInjector({ providers: await options.providers?.(request) });
  const navigation = createNavigation(matcher, {
    injector: root,
    environment: 'server',
    generation: options.generation,
    onHistoryError: options.onError,
  });
  let closed = false,
    handedOff = false;
  function close() {
    if (closed) return;
    closed = true;
    request.signal.removeEventListener('abort', close);
    try {
      navigation.dispose();
    } finally {
      root.dispose();
    }
  }
  try {
    const result = await navigation.navigate(href, {
      history: 'none',
      abortSignal: request.signal,
      expectedPlan: expected?.keys,
      expectedRootId: expected?.rootId,
      expectedGeneration: expected?.generation,
    });
    if (result.status === 'denied') return json({ status: 'denied' }, 403);
    if (result.status === 'redirect')
      return expected
        ? json({ status: 'redirect', href: result.href }, 200)
        : new Response(null, {
            status: 307,
            headers: { location: result.href, 'cache-control': 'private, no-store' },
          });
    if (result.status === 'route-match-conflict')
      return json({ status: 'route-match-conflict' }, 409);
    if (result.status !== 'committed') return json({ status: 'cancelled' }, 408);
    const { snapshot } = result;
    const transfer = readRouteTransfer({
      protocol: 1,
      generation: options.generation,
      rootId: snapshot.plan.rootId,
      href: snapshot.plan.href,
      routes: [...snapshot.routes.values()].map((frame) => ({
        instanceKey: frame.match.instanceKey,
        data: options.selectData?.(frame) ?? {},
      })),
    });
    if (request.signal.aborted) return json({ status: 'cancelled' }, 408);
    request.signal.addEventListener('abort', close, { once: true });
    handedOff = true;
    return { navigation, snapshot, transfer, close };
  } finally {
    if (!handedOff) close();
  }
}

/** Run independent server recognition, guards and resolvers before exposing a renderable document.
 * @typeParam Routes - Route declarations with server-owned policy and resolver implementations.
 * @param request - Incoming GET request; fragment data is ignored.
 * @param matcher - Shared static route matcher for this host.
 * @param options - Provider factory, server generation and allowlisted transfer selection.
 * @returns An owned render context on success, otherwise a response carrying status or redirect.
 */
export async function prepareRouteDocument<Routes extends readonly RouteDefinition[]>(
  request: Request,
  matcher: RouteMatcher<Routes>,
  options: RouteServerOptions,
): Promise<PreparedDocument<Routes> | Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD')
    return new Response(null, { status: 405, headers: { allow: 'GET, HEAD' } });
  try {
    const url = new URL(request.url);
    return await prepare(request, url.pathname + url.search, matcher, options);
  } catch (error) {
    return configError(error);
  }
}

/** Handle a POST to the application's data endpoint using a fresh root and independent authorization.
 * @typeParam Routes - Route declarations used for independent server matching.
 * @param request - JSON body with protocol, generation, rootId, href and expected instanceKeys.
 * @param matcher - Server's static declarations and callbacks.
 * @param options - Request provider policy and transfer allowlist.
 * @returns JSON containing approved data, explicit redirect, conflict, denial or a bounded error.
 * A cross-origin `Origin` header is refused with 403 and a different generation with 409
 * `stale-generation`, both before recognition or resolution.
 */
export async function handleRouteData<Routes extends readonly RouteDefinition[]>(
  request: Request,
  matcher: RouteMatcher<Routes>,
  options: RouteServerOptions,
): Promise<Response> {
  if (request.method !== 'POST')
    return new Response(null, { status: 405, headers: { allow: 'POST' } });
  const origin = request.headers.get('origin');
  if (
    (origin !== null && origin !== (options.origin ?? new URL(request.url).origin)) ||
    request.headers.get('sec-fetch-site') === 'cross-site'
  )
    return json({ error: 'forbidden-origin' }, 403);
  if (
    request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json'
  )
    return json({ error: 'expected-json' }, 415);
  let input: unknown;
  try {
    input = await readJsonBody(request, 65536);
  } catch (error) {
    return json(
      { error: 'invalid-request' },
      error instanceof RouteError && error.code === 'message-too-large' ? 413 : 400,
    );
  }
  if (!input || typeof input !== 'object') return json({ error: 'invalid-request' }, 400);
  const data = input as Record<string, unknown>;
  if (
    data.protocol !== 1 ||
    typeof data.generation !== 'string' ||
    typeof data.rootId !== 'string' ||
    typeof data.href !== 'string' ||
    !Array.isArray(data.instanceKeys) ||
    data.instanceKeys.some((x) => typeof x !== 'string')
  )
    return json({ error: 'invalid-request' }, 400);
  // A different deployment cannot share this plan or codec. Nothing is recognized or resolved.
  if (options.generation && data.generation !== options.generation)
    return json({ status: 'stale-generation' }, 409);
  try {
    const url = parseRouteUrl(data.href);
    if (url.fragment !== null) return json({ error: 'fragment-in-data-request' }, 400);
    const accepted = await prepare(request, serializeRouteUrl(url), matcher, options, {
      rootId: data.rootId,
      generation: data.generation,
      keys: data.instanceKeys,
    });
    if (accepted instanceof Response) return accepted;
    try {
      return json({ status: 'data', transfer: accepted.transfer }, 200);
    } finally {
      accepted.close();
    }
  } catch (error) {
    return configError(error);
  }
}
