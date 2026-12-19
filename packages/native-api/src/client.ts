import { runRequest, timeoutHeader } from './cancellation.ts';
import {
  type ApiResult,
  apiFailure,
  isApiErrorCode,
  isJson,
  type NativeRoute,
  type RequestOptions,
  type RouteInput,
  type RouteOutput,
} from './contracts.ts';
import type { NativeRegistry } from './dispatch.ts';

/**
 * Sends one request for a route ID and resolves with its result. Create one with
 * {@link createLocalTransport} or {@link createHttpTransport}.
 */
export type NativeTransport = (
  routeId: string,
  input: unknown,
  options?: RequestOptions,
) => Promise<ApiResult<unknown>>;

/**
 * Typed client with one method per declared route. Each method takes the route's input and
 * optional {@link RequestOptions}, and resolves with an {@link ApiResult}.
 * @typeParam Routes - Route declarations keyed by method name.
 */
export type NativeClient<Routes extends Readonly<Record<string, NativeRoute>>> = {
  readonly [Name in keyof Routes]: (
    input: RouteInput<Routes[Name]>,
    options?: RequestOptions,
  ) => Promise<ApiResult<RouteOutput<Routes[Name]>>>;
};

/**
 * Generate a typed method for each declared route using the selected transport.
 * @typeParam Routes - Route declarations keyed by method name.
 * @param routes - Routes the client may call. Each key becomes a method name.
 * @param transport - Carries each call to a registry.
 * @returns A frozen object of route methods.
 */
export function createClient<const Routes extends Readonly<Record<string, NativeRoute>>>(
  routes: Routes,
  transport: NativeTransport,
): NativeClient<Routes> {
  return Object.freeze(
    Object.fromEntries(
      Object.entries(routes).map(([name, route]) => [
        name,
        (input: unknown, options?: RequestOptions) => transport(route.id, input, options),
      ]),
    ),
  ) as NativeClient<Routes>;
}

/**
 * Call a registry directly in the current process. Requests arrive with transport `local`, so
 * routes with `server` exposure answer `NOT_FOUND`.
 * @param registry - Registry or registry slot that runs the handlers.
 * @returns A transport for {@link createClient}.
 */
export function createLocalTransport(registry: NativeRegistry): NativeTransport {
  return (routeId, input, options) =>
    registry.dispatch({
      ...options,
      routeId,
      input,
      transport: 'local',
    });
}

/**
 * Call a registry served over HTTP. Each request is a JSON `POST` to `/api/` followed by the
 * route ID, sent without cookies and without following redirects. The `authorization` option
 * becomes the `Authorization` header and `timeoutMs` the `x-joinbud-timeout-ms` header.
 * Input that is not plain JSON gives `INVALID_INPUT` without a request. A network failure or a
 * response in another format gives `UNAVAILABLE`.
 * @param base - Origin of the server: `https:` for any host, or `http:` for a loopback IP address
 * such as `127.0.0.1` or `[::1]`. It may not include credentials, a path, a query or a fragment.
 * @returns A transport for {@link createClient}.
 * @throws TypeError when `base` is not a URL or is not an allowed origin.
 */
export function createHttpTransport(base: string | URL): NativeTransport {
  let origin: URL;
  try {
    origin = new URL(base);
  } catch {
    throw new TypeError('Invalid native API origin');
  }
  const loopback = /^127(?:\.\d{1,3}){3}$/.test(origin.hostname) || origin.hostname === '[::1]';
  if (
    (origin.protocol !== 'https:' && (origin.protocol !== 'http:' || !loopback)) ||
    origin.username ||
    origin.password ||
    origin.pathname !== '/' ||
    origin.search ||
    origin.hash
  ) {
    throw new TypeError('Native API transport requires an HTTPS origin or a loopback IP origin');
  }

  return (routeId, input, options) =>
    runRequest(options, async (signal) => {
      try {
        if (!isJson(input)) return apiFailure('INVALID_INPUT');
        const headers = new Headers({ 'Content-Type': 'application/json' });
        if (options?.authorization !== undefined)
          headers.set('Authorization', options.authorization);
        if (options?.timeoutMs !== undefined) headers.set(timeoutHeader, String(options.timeoutMs));

        const response = await fetch(new URL(`/api/${encodeURIComponent(routeId)}`, origin), {
          method: 'POST',
          credentials: 'omit',
          headers,
          redirect: 'error',
          body: JSON.stringify(input),
          signal,
        });
        const body: unknown = await response.json();
        if (!body || typeof body !== 'object' || !('ok' in body)) return apiFailure('UNAVAILABLE');
        if (body.ok === true && response.ok && 'value' in body && isJson(body.value)) {
          return { ok: true, value: body.value };
        }
        if (
          body.ok === false &&
          'error' in body &&
          body.error &&
          typeof body.error === 'object' &&
          'code' in body.error &&
          isApiErrorCode(body.error.code)
        ) {
          return apiFailure(body.error.code);
        }
        return apiFailure('UNAVAILABLE');
      } catch {
        return apiFailure('UNAVAILABLE');
      }
    });
}
