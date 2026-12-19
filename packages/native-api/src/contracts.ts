import type { StandardSchemaV1 } from '@standard-schema/spec';

/** Version of the native API request and result contract described by this package. */
export const apiProtocol = 1;
export const routeIdPattern = /^[A-Za-z][A-Za-z0-9]*(?:[.-][A-Za-z0-9]+)*$/;

/** How a request reached the registry: `local` for a direct call in the same process, `http` for a
 * request received by the server. */
export type TransportKind = 'local' | 'http';
/** Transports that may reach a route: `portable` allows both, `local` only direct calls and
 * `server` only HTTP requests. */
export type RouteExposure = 'portable' | 'local' | 'server';

/**
 * Shared declaration of one API route. The handler and the client both import it.
 * @typeParam Id - Literal route ID.
 * @typeParam Input - Standard Schema that validates the request input.
 * @typeParam Output - Standard Schema that validates the handler's result.
 */
export interface NativeRoute<
  Id extends string = string,
  Input extends StandardSchemaV1 = StandardSchemaV1,
  Output extends StandardSchemaV1 = StandardSchemaV1,
> {
  /** Unique name of the route, also the last segment of its HTTP path. Letters and digits in
   * groups separated by `.` or `-`, starting with a letter, at most 96 characters. */
  readonly id: Id;
  /** Transports allowed to reach the route. */
  readonly exposure: RouteExposure;
  /** Validates the request input. The handler receives the schema's output value. */
  readonly input: Input;
  /** Validates the value returned by the handler. The caller receives the schema's output value. */
  readonly output: Output;
  /** Permission checked by the registry's `authorize` callback. A route with a permission
   * requires the caller's `authorization` value. */
  readonly permission?: string;
}

/** Value a caller passes to a route: the input type of its input schema.
 * @typeParam Route - Route declaration to read. */
export type RouteInput<Route extends NativeRoute> = StandardSchemaV1.InferInput<Route['input']>;
/** Value a caller receives from a route: the output type of its output schema.
 * @typeParam Route - Route declaration to read. */
export type RouteOutput<Route extends NativeRoute> = StandardSchemaV1.InferOutput<Route['output']>;

/**
 * Check a route ID and return a frozen copy of the declaration.
 * @typeParam Id - Literal route ID.
 * @typeParam Input - Standard Schema that validates the request input.
 * @typeParam Output - Standard Schema that validates the handler's result.
 * @param route - ID, exposure, schemas and optional permission.
 * @returns The frozen route declaration.
 * @throws TypeError when the ID is longer than 96 characters or has a different form.
 */
export function defineRoute<
  const Id extends string,
  Input extends StandardSchemaV1,
  Output extends StandardSchemaV1,
>(route: NativeRoute<Id, Input, Output>): NativeRoute<Id, Input, Output> {
  if (route.id.length > 96 || !routeIdPattern.test(route.id)) {
    throw new TypeError(`Invalid native API route ID: ${route.id}`);
  }
  return Object.freeze({ ...route });
}

/** Per-call options accepted by every client method and by a registry dispatch. */
export interface RequestOptions {
  /** Credential of the caller. The registry passes it to `authorize`, and the HTTP transport
   * sends it as the `Authorization` header. */
  readonly authorization?: string;
  /** Cancels the request. The result is then a `CANCELLED` failure. */
  readonly signal?: AbortSignal;
  /** Deadline in milliseconds, an integer from 1 to 300,000. The result is a `DEADLINE_EXCEEDED`
   * failure once it passes; any other number gives `INVALID_INPUT`. */
  readonly timeoutMs?: number;
}

/** One request handed to a registry by a transport. */
export interface DispatchRequest extends RequestOptions {
  /** Identifier reported to the handler. The registry generates a random UUID when it is absent. */
  readonly requestId?: string;
  /** ID of the route to run. */
  readonly routeId: string;
  /** Unvalidated request input. It must be plain JSON data. */
  readonly input: unknown;
  /** Transport that received the request. The registry compares it with the route's exposure. */
  readonly transport: TransportKind;
}

/**
 * Facts about the current request, passed to the handler as its second argument.
 * @typeParam Services - Value supplied by the registry's `createScope`.
 */
export interface RequestContext<Services = unknown> {
  /** Identifier of this request. */
  readonly requestId: string;
  /** ID of the route being run. */
  readonly routeId: string;
  /** Transport that received the request. */
  readonly transport: TransportKind;
  /** Aborts when the caller cancels or the deadline passes. Pass it to asynchronous work. */
  readonly signal: AbortSignal;
  /** Credential supplied by the caller, if any. */
  readonly authorization?: string;
  /** Services of the request scope. `undefined` for a registry without `createScope`, and while
   * `authorize` and `createScope` themselves run. */
  readonly services: Services;
}

/**
 * Services created for one request and their optional cleanup.
 * @typeParam Services - Value exposed to the handler as `ctx.services`.
 */
export interface RequestScope<Services = unknown> {
  /** Value exposed to the handler as `ctx.services`. */
  readonly services: Services;
  /** Runs once the handler settles and its output is checked, after success or failure. */
  dispose?(): void | PromiseLike<void>;
}

/** Request context passed to the registry's `authorize` callback, with the route's permission. */
export type AuthorizationContext = RequestContext & { readonly permission: string };

const messages = {
  NOT_FOUND: 'API route is unavailable',
  INVALID_INPUT: 'Request input is invalid',
  UNAUTHORIZED: 'Authorization is required',
  FORBIDDEN: 'Access is denied',
  CANCELLED: 'Request was cancelled',
  DEADLINE_EXCEEDED: 'Request deadline exceeded',
  INTERNAL: 'Request could not be completed',
  UNAVAILABLE: 'API transport is unavailable',
} as const;

/**
 * Failure codes shared by both transports: `NOT_FOUND`, `INVALID_INPUT`, `UNAUTHORIZED`,
 * `FORBIDDEN`, `CANCELLED`, `DEADLINE_EXCEEDED`, `INTERNAL` and `UNAVAILABLE`. Each code has one
 * fixed message.
 */
export type ApiErrorCode = keyof typeof messages;

/** Failed result of a request. Its message is fixed per code and carries no handler details. */
export interface ApiFailure {
  /** Marks the result as a failure. */
  readonly ok: false;
  /** Reason for the failure. */
  readonly error: {
    /** Code to branch on. */
    readonly code: ApiErrorCode;
    /** Fixed English description of the code. */
    readonly message: string;
  };
}

/** Outcome of a request: the validated value, or a failure with a code. Client methods resolve
 * with this result and do not reject for request failures.
 * @typeParam Value - Value of a successful request. */
export type ApiResult<Value> = { readonly ok: true; readonly value: Value } | ApiFailure;

export function apiFailure(code: ApiErrorCode): ApiFailure {
  return { ok: false, error: { code, message: messages[code] } };
}

export function isApiErrorCode(value: unknown): value is ApiErrorCode {
  return typeof value === 'string' && Object.hasOwn(messages, value);
}

/** Plain JSON data stays identical across compatible transports. */
export function isJson(value: unknown, ancestors = new Set<object>(), depth = 0): boolean {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value) && !Object.is(value, -0);
  if (typeof value !== 'object' || depth === 64 || ancestors.has(value)) return false;

  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      if (
        Object.getPrototypeOf(value) !== Array.prototype ||
        Reflect.ownKeys(value).length !== value.length + 1
      )
        return false;
      for (let index = 0; index < value.length; index++) {
        const entry = Object.getOwnPropertyDescriptor(value, index);
        if (!entry || !('value' in entry) || !isJson(entry.value, ancestors, depth + 1)) {
          return false;
        }
      }
      return true;
    }
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return false;
    for (const key of Reflect.ownKeys(value)) {
      const entry = Object.getOwnPropertyDescriptor(value, key);
      if (
        typeof key !== 'string' ||
        !entry?.enumerable ||
        !('value' in entry) ||
        !isJson(entry.value, ancestors, depth + 1)
      ) {
        return false;
      }
    }
    return true;
  } finally {
    ancestors.delete(value);
  }
}
