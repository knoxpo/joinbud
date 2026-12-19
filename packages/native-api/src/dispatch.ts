import type { StandardSchemaV1 } from '@standard-schema/spec';
import { runRequest } from './cancellation.ts';
import {
  type ApiErrorCode,
  type ApiResult,
  type AuthorizationContext,
  apiFailure,
  type DispatchRequest,
  isApiErrorCode,
  isJson,
  type NativeRoute,
  type RequestContext,
  type RequestScope,
} from './contracts.ts';

type Awaitable<Value> = Value | PromiseLike<Value>;

const invokeHandler = Symbol('JoinBud Native API handler');

/**
 * Throw from a handler to return a specific failure code to the caller. Its message is the fixed
 * message of the code. Any other error thrown by a handler becomes `INTERNAL`.
 */
export class NativeApiError extends Error {
  /** Failure code returned to the caller. */
  readonly code: ApiErrorCode;

  /** @param code - Failure code returned to the caller. */
  constructor(code: ApiErrorCode) {
    super(apiFailure(code).error.message);
    this.name = 'NativeApiError';
    this.code = code;
  }
}

/**
 * A route paired with its implementation. Create one with {@link defineHandler}.
 * @typeParam Services - Request services the implementation reads from its context.
 */
export interface NativeHandler<Services = unknown> {
  /** Route this handler implements. */
  readonly route: NativeRoute;
  /** Implementation, callable only by the registry. */
  readonly [invokeHandler]: (input: unknown, ctx: RequestContext<Services>) => Awaitable<unknown>;
}

/**
 * Pair a route with the function that implements it.
 * @typeParam Route - Route declaration, which fixes the input and result types.
 * @typeParam Services - Request services read from `ctx.services`.
 * @param route - Route to implement.
 * @param handler - Receives the validated input and the request context. Its result is checked
 * against the route's output schema.
 * @returns A frozen handler for {@link createRegistry}.
 */
export function defineHandler<Route extends NativeRoute, Services = unknown>(
  route: Route,
  handler: (
    input: StandardSchemaV1.InferOutput<Route['input']>,
    ctx: RequestContext<Services>,
  ) => Awaitable<StandardSchemaV1.InferInput<Route['output']>>,
): NativeHandler<Services> {
  return Object.freeze({
    route,
    [invokeHandler]: (input: unknown, ctx: RequestContext<Services>) =>
      handler(input as StandardSchemaV1.InferOutput<Route['input']>, ctx),
  });
}

/**
 * Handlers and request policy of one registry.
 * @typeParam Services - Request services created by `createScope`.
 */
export interface RegistryOptions<Services = unknown> {
  /** Handlers to serve. Each route ID may appear once. */
  readonly handlers: readonly NativeHandler<Services>[];
  /** Decides whether the caller's credential grants the route's permission. Only exactly `true`
   * grants it. Without this callback no permission is granted. */
  readonly authorize?: (ctx: AuthorizationContext) => Awaitable<boolean>;
  /** Creates the services of one request after its input is valid. */
  readonly createScope?: (ctx: RequestContext) => Awaitable<RequestScope<Services>>;
}

/** Runs requests against a fixed set of handlers. */
export interface NativeRegistry {
  /**
   * Run one request. In order: find the route and compare its exposure with the transport, check
   * the permission, validate the input, create the scope, run the handler, validate the output
   * and dispose the scope. Failures resolve as an {@link ApiFailure}.
   * @param request - Route ID, input, transport and request options.
   */
  dispatch(request: DispatchRequest): Promise<ApiResult<unknown>>;
}

/**
 * Create a registry whose handlers need no request services.
 * @param options - Handlers and optional authorization.
 * @returns A frozen registry.
 * @throws TypeError when two handlers share a route ID.
 */
export function createRegistry(options: RegistryOptions): NativeRegistry;
/**
 * Create a registry that builds services for each request.
 * @typeParam Services - Value handlers read from `ctx.services`.
 * @param options - Handlers, optional authorization and the required `createScope`.
 * @returns A frozen registry.
 * @throws TypeError when two handlers share a route ID.
 */
export function createRegistry<Services>(
  options: RegistryOptions<Services> & Required<Pick<RegistryOptions<Services>, 'createScope'>>,
): NativeRegistry;
export function createRegistry<Services>({
  handlers,
  authorize,
  createScope,
}: RegistryOptions<Services>): NativeRegistry {
  const routes = new Map<string, NativeHandler<Services>>();
  for (const handler of handlers) {
    const id = handler.route.id;
    if (routes.has(id)) throw new TypeError(`Duplicate native API route ID: ${id}`);
    routes.set(id, handler);
  }

  return Object.freeze({
    dispatch(request: DispatchRequest) {
      const handler = routes.get(request.routeId);
      const exposure = handler?.route.exposure;
      const { transport } = request;
      const available =
        (transport === 'local' && (exposure === 'local' || exposure === 'portable')) ||
        (transport === 'http' && (exposure === 'server' || exposure === 'portable'));
      if (!handler || !available) {
        return Promise.resolve(apiFailure('NOT_FOUND'));
      }

      return runRequest(
        request,
        async (signal) => {
          try {
            const ctx: RequestContext = Object.freeze({
              requestId: request.requestId ?? crypto.randomUUID(),
              routeId: handler.route.id,
              transport: request.transport,
              authorization: request.authorization,
              signal,
              services: undefined,
            });

            const { permission, input, output } = handler.route;
            if (permission) {
              if (!ctx.authorization?.trim()) return apiFailure('UNAUTHORIZED');
              if ((await authorize?.({ ...ctx, permission })) !== true)
                return apiFailure('FORBIDDEN');
              signal.throwIfAborted();
            }

            if (!isJson(request.input)) return apiFailure('INVALID_INPUT');
            const parsed = await input['~standard'].validate(structuredClone(request.input));
            if (parsed.issues) return apiFailure('INVALID_INPUT');
            signal.throwIfAborted();

            const scope = await createScope?.(ctx);
            try {
              signal.throwIfAborted();
              // Handlers without a scope use the default unknown service type.
              const handlerContext = Object.freeze({
                ...ctx,
                services: scope?.services,
              }) as RequestContext<Services>;
              const value = await handler[invokeHandler](parsed.value, handlerContext);
              signal.throwIfAborted();
              const checked = await output['~standard'].validate(value);
              if (checked.issues || !isJson(checked.value)) return apiFailure('INTERNAL');
              return { ok: true, value: structuredClone(checked.value) };
            } finally {
              await scope?.dispose?.();
            }
          } catch (error) {
            return apiFailure(
              error instanceof NativeApiError && isApiErrorCode(error.code)
                ? error.code
                : 'INTERNAL',
            );
          }
        },
        transport === 'http',
      );
    },
  });
}

/**
 * Replace an entire registry atomically while existing requests use their captured registry.
 * @param initial - Registry that serves requests until the first replacement.
 * @returns A registry that forwards each new request to the current registry. `generation` starts
 * at 1 and increases with each `replace`.
 */
export function createRegistrySlot(initial: NativeRegistry): NativeRegistry & {
  readonly generation: number;
  replace(next: NativeRegistry): void;
} {
  let current = initial;
  let generation = 1;
  return Object.freeze({
    get generation() {
      return generation;
    },
    replace(next: NativeRegistry) {
      current = next;
      generation++;
    },
    dispatch(request: DispatchRequest) {
      return current.dispatch(request);
    },
  });
}
