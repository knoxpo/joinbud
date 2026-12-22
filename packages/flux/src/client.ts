import { Buffer } from 'node:buffer';
import { createRequire } from 'node:module';

/** Continue the current request through the remaining interceptors. */
export type FluxNext = (request: Request) => Promise<Response>;

/** Inspect or replace a request or its response. */
export type FluxInterceptor = (request: Request, next: FluxNext) => Response | Promise<Response>;

/** Return a replacement request or leave the current request in place. */
export type FluxRequestHook = (
  request: Request,
) => Request | void | Promise<Request | undefined> | Promise<void>;

/** Handle a response and the request forwarded by this layer. */
export type FluxResponseHook = (
  response: Response,
  request: Request,
) => Response | void | Promise<Response | undefined> | Promise<void>;

/** Observe a rejection or recover with a replacement response. */
export type FluxErrorHook = (error: unknown, request: Request) => ReturnType<FluxResponseHook>;

export interface FluxInterceptorHooks {
  onRequest?: FluxRequestHook;
  onResponse?: FluxResponseHook;
  onError?: FluxErrorHook;
}

/** Limits, trust roots, and the single HTTPS origin for a server-side client. */
export interface FluxClientOptions {
  origin: string;
  connectTimeoutMs?: number;
  readTimeoutMs?: number;
  totalTimeoutMs?: number;
  maxRequestBytes?: number;
  maxResponseBytes?: number;
  maxInFlight?: number;
  maxIdlePerOrigin?: number;
  privateCaPem?: string;
  onRequest?: FluxRequestHook;
  onResponse?: FluxResponseHook;
  /** Client-local interceptors, with the first registered interceptor outermost. */
  interceptors?: readonly (FluxInterceptor | FluxInterceptorHooks)[];
}

/** A direct request transport for Node and Bun. */
export interface FluxClient {
  /** Send a path or URL with redirects disabled by default. */
  fetch(input: string | URL, init?: RequestInit): Promise<Response>;
  /** Send a prebuilt request with `redirect: 'error'`. */
  fetch(request: Request): Promise<Response>;
  close(): void;
}

/** Failure reported by the native engine or its JavaScript adapter. */
export class FluxError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly mayHaveExecuted = false,
  ) {
    super(message);
    this.name = 'FluxError';
  }
}

interface NativeHeader {
  name: string;
  value: Buffer;
}

interface NativeCancellation {
  cancel(): void;
}

interface NativeResponse {
  status: number;
  headers: NativeHeader[];
  body: Buffer<ArrayBuffer>;
}

interface NativeClient {
  readonly maxRequestBytes: number;
  readonly maxInFlight: number;
  readonly totalTimeoutMs: number;
  send(
    request: { method: string; url: string; headers: NativeHeader[]; body: Buffer },
    cancel: NativeCancellation,
  ): Promise<{
    response?: NativeResponse;
    failure?: { code: string; message: string; mayHaveExecuted: boolean };
  }>;
  close(): void;
}

interface NativeAddon {
  NativeClient: new (
    options: Omit<FluxClientOptions, 'interceptors' | 'onRequest' | 'onResponse'>,
  ) => NativeClient;
  NativeCancellation: new () => NativeCancellation;
}

interface InterceptedCall {
  callerSignal: AbortSignal;
  mayHaveExecuted: boolean;
}

type Dispatch = (request: Request, call: InterceptedCall) => Promise<Response>;

const require = createRequire(import.meta.url);
const emptyBody = Buffer.alloc(0);
const numericOptions = [
  'connectTimeoutMs',
  'readTimeoutMs',
  'totalTimeoutMs',
  'maxRequestBytes',
  'maxResponseBytes',
  'maxInFlight',
  'maxIdlePerOrigin',
] as const;

function loadAddon(): NativeAddon {
  if (process.platform !== 'darwin' || process.arch !== 'arm64') {
    throw new FluxError('UNAVAILABLE', 'Flux native execution requires macOS arm64');
  }
  try {
    return require('./native/joinbud-flux.node') as NativeAddon;
  } catch {
    throw new FluxError('UNAVAILABLE', 'The Flux native addon could not be loaded');
  }
}

export function createRequest(input: string | URL, origin: string, init?: RequestInit): Request {
  try {
    return new Request(new URL(input, origin), { ...init, redirect: init?.redirect ?? 'error' });
  } catch {
    throw new FluxError('INVALID_REQUEST', 'Flux could not create the request');
  }
}

export function isSafeMethod(method: string): boolean {
  return ['GET', 'HEAD', 'OPTIONS', 'TRACE'].includes(method);
}

export function validateRequest(request: Request, origin: string, credentials: RequestCredentials) {
  if (!(request instanceof Request)) {
    throw new FluxError('INVALID_REQUEST', 'Flux requires a Request');
  }
  const url = new URL(request.url);
  if (url.protocol !== 'https:' || url.origin !== origin || url.username || url.password) {
    throw new FluxError('POLICY_VIOLATION', 'Flux requests must use the configured HTTPS origin');
  }
  if (
    request.redirect !== 'error' ||
    (request.mode !== 'cors' && request.mode !== 'same-origin') ||
    request.cache !== 'default' ||
    request.credentials !== credentials ||
    (request.referrer !== 'about:client' && request.referrer !== '') ||
    request.referrerPolicy ||
    request.integrity ||
    request.keepalive
  ) {
    throw new FluxError('UNSUPPORTED_CAPABILITY', 'Flux does not support these Request options');
  }
}

function encodeHeader(name: string, value: string): NativeHeader {
  const bytes = Buffer.from(value, 'latin1');
  if (bytes.toString('latin1') !== value) {
    throw new FluxError('INVALID_REQUEST', 'Flux header values must be byte strings');
  }
  return { name, value: bytes };
}

function requestHeaders(headers: Headers): NativeHeader[] {
  const result: NativeHeader[] = [];
  for (const [name, value] of headers) {
    if (name !== 'set-cookie') result.push(encodeHeader(name, value));
  }
  for (const value of headers.getSetCookie()) {
    result.push(encodeHeader('set-cookie', value));
  }
  return result;
}

async function readRequestBody(
  request: Request,
  limit: number,
  signal: AbortSignal,
  checkDeadline: () => void,
): Promise<Buffer> {
  if (!request.body) return emptyBody;
  if (request.bodyUsed || request.body.locked) {
    throw new FluxError('INVALID_REQUEST', 'Flux requires an unread request body');
  }
  const reader = request.body.getReader();
  const stop = () => {
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener('abort', stop, { once: true });
  try {
    let buffer = emptyBody;
    let length = 0;
    for (;;) {
      const { value, done } = await reader.read();
      checkDeadline();
      if (done) return buffer.subarray(0, length);
      if (!(value instanceof Uint8Array)) {
        throw new FluxError('INVALID_REQUEST', 'Flux request body chunks must be bytes');
      }
      if (value.byteLength > limit - length) {
        throw new FluxError('RESOURCE_LIMIT', 'Flux request body exceeds its byte limit');
      }
      const requiredLength = length + value.byteLength;
      if (requiredLength > buffer.length) {
        const capacity = Math.min(limit, Math.max(requiredLength, buffer.length * 2, 4096));
        const expanded = Buffer.alloc(capacity);
        buffer.copy(expanded, 0, 0, length);
        buffer = expanded;
      }
      buffer.set(value, length);
      length = requiredLength;
    }
  } catch (error) {
    stop();
    if (error instanceof FluxError) throw error;
    throw new FluxError('INVALID_REQUEST', 'Flux could not read the request body');
  } finally {
    signal.removeEventListener('abort', stop);
    reader.releaseLock();
  }
}

function makeResponse(
  response: NativeResponse,
  method: string,
  mayHaveExecuted: boolean,
): Response {
  if (response.status < 200 || response.status > 599) {
    throw new FluxError(
      'INVALID_RESPONSE',
      'Flux received an unsupported HTTP status',
      mayHaveExecuted,
    );
  }
  try {
    const headers = new Headers();
    for (const header of response.headers)
      headers.append(header.name, header.value.toString('latin1'));
    const bodyless = method === 'HEAD' || [204, 205, 304].includes(response.status);
    return new Response(bodyless ? null : response.body, {
      status: response.status,
      headers,
    });
  } catch {
    throw new FluxError(
      'INVALID_RESPONSE',
      'Flux could not represent the response',
      mayHaveExecuted,
    );
  }
}

function createHookInterceptor({
  onRequest,
  onResponse,
  onError,
}: FluxInterceptorHooks): FluxInterceptor | undefined {
  if (!onRequest && !onResponse && !onError) return undefined;
  return async (request, next) => {
    let forwarded = request;
    try {
      if (onRequest) forwarded = (await onRequest(request)) ?? request;
      const response = await next(forwarded);
      return onResponse ? ((await onResponse(response, forwarded)) ?? response) : response;
    } catch (error) {
      const recovery = onError ? await onError(error, forwarded) : undefined;
      if (recovery !== undefined) return recovery;
      throw error;
    }
  };
}

export function compileInterceptors(
  interceptors: readonly (FluxInterceptor | FluxInterceptorHooks)[],
  hooks: FluxInterceptorHooks,
): FluxInterceptor[] {
  const chain: FluxInterceptor[] = [];
  const outer = createHookInterceptor(hooks);
  if (outer) chain.push(outer);
  for (const interceptor of interceptors) {
    const handler =
      typeof interceptor === 'function' ? interceptor : createHookInterceptor(interceptor);
    if (handler) chain.push(handler);
  }
  return chain;
}

/** Create an HTTP client with bounded response buffering and verified TLS for one origin. */
export function createFluxClient(options: FluxClientOptions): FluxClient {
  const { interceptors = [], onRequest, onResponse, ...transportOptions } = options;
  const chain = compileInterceptors(interceptors, { onRequest, onResponse });
  for (const field of numericOptions) {
    const value = transportOptions[field];
    const minimum = field === 'maxIdlePerOrigin' ? 0 : 1;
    if (
      value !== undefined &&
      (!Number.isInteger(value) || value < minimum || value > 2147483647)
    ) {
      throw new FluxError('INVALID_CONFIGURATION', `Invalid Flux option ${field}`);
    }
  }

  const addon = loadAddon();
  let native: NativeClient;
  try {
    native = new addon.NativeClient(transportOptions);
  } catch (error) {
    throw new FluxError(
      'INVALID_CONFIGURATION',
      error instanceof Error ? error.message : 'Invalid Flux configuration',
    );
  }
  const origin = new URL(transportOptions.origin).origin;
  const { maxInFlight, maxRequestBytes, totalTimeoutMs } = native;
  const credentials = new Request(origin).credentials;
  const lifetime = new AbortController();
  let active = 0;

  function checkRequest(request: Request, callerSignal?: AbortSignal) {
    validateRequest(request, origin, credentials);
    if (lifetime.signal.aborted || request.signal.aborted || callerSignal?.aborted) {
      throw new FluxError('ABORTED', 'Flux request was cancelled');
    }
  }

  async function dispatch(request: Request, call?: InterceptedCall): Promise<Response> {
    if (active >= maxInFlight) {
      throw new FluxError('RESOURCE_LIMIT', 'Flux request concurrency limit reached');
    }
    active += 1;
    const cancellation = new addon.NativeCancellation();
    const timeout = new AbortController();
    const expiresAt = performance.now() + totalTimeoutMs;
    const timer = setTimeout(() => timeout.abort(), totalTimeoutMs);
    const signal = AbortSignal.any([
      request.signal,
      call?.callerSignal ?? request.signal,
      lifetime.signal,
      timeout.signal,
    ]);
    const stop = () => cancellation.cancel();
    signal.addEventListener('abort', stop, { once: true });
    const checkDeadline = () => {
      if (timeout.signal.aborted || performance.now() >= expiresAt) {
        throw new FluxError('TIMEOUT', 'Flux request exceeded its deadline');
      }
      if (signal.aborted) throw new FluxError('ABORTED', 'Flux request was cancelled');
    };
    const mayHaveExecuted = !isSafeMethod(request.method);
    if (call) call.mayHaveExecuted = mayHaveExecuted;
    try {
      const body =
        request.body === null && (request.method === 'GET' || request.method === 'HEAD')
          ? emptyBody
          : await readRequestBody(request, maxRequestBytes, signal, checkDeadline);
      checkDeadline();
      const headers = requestHeaders(request.headers);
      let pending: ReturnType<NativeClient['send']>;
      try {
        pending = native.send(
          { method: request.method, url: request.url, headers, body },
          cancellation,
        );
      } catch {
        throw new FluxError('INVALID_REQUEST', 'Flux could not dispatch the request');
      }
      const { response, failure } = await pending.catch(() => {
        if (mayHaveExecuted) {
          throw new FluxError('OUTCOME_UNKNOWN', 'Flux request outcome is unknown', true);
        }
        throw new FluxError('NETWORK', 'Flux request failed');
      });
      if (failure) {
        if (failure.code === 'ABORTED' && timeout.signal.aborted) {
          throw new FluxError(
            'TIMEOUT',
            'Flux request exceeded its deadline',
            failure.mayHaveExecuted,
          );
        }
        throw new FluxError(failure.code, failure.message, failure.mayHaveExecuted);
      }
      if (!response) {
        throw new FluxError('INVALID_RESPONSE', 'Flux received no response', mayHaveExecuted);
      }
      return makeResponse(response, request.method, mayHaveExecuted);
    } finally {
      signal.removeEventListener('abort', stop);
      clearTimeout(timer);
      active -= 1;
    }
  }

  const intercept = chain.length
    ? chain.reduceRight<Dispatch>(
        (next, interceptor) => async (request, call) => {
          let canForward = true;
          try {
            const result = interceptor(request, async (forwarded) => {
              if (!canForward) {
                throw new FluxError(
                  'POLICY_VIOLATION',
                  'Flux interceptor can forward only once while it is running',
                  call.mayHaveExecuted,
                );
              }
              canForward = false;
              checkRequest(forwarded, call.callerSignal);
              return next(forwarded, call);
            });
            return result instanceof Response ? result : await result;
          } finally {
            canForward = false;
          }
        },
        dispatch,
      )
    : undefined;

  return {
    async fetch(input: string | URL | Request, init?: RequestInit) {
      const request =
        typeof input === 'string' || input instanceof URL
          ? createRequest(input, origin, init)
          : input;
      checkRequest(request);
      if (!intercept) return dispatch(request);

      const completion = new AbortController();
      const call = {
        callerSignal: AbortSignal.any([request.signal, completion.signal]),
        mayHaveExecuted: false,
      };
      try {
        const response = await intercept(request, call);
        if (call.callerSignal.aborted || lifetime.signal.aborted) {
          throw new FluxError('ABORTED', 'Flux request was cancelled', call.mayHaveExecuted);
        }
        if (!(response instanceof Response)) {
          throw new FluxError(
            'INVALID_RESPONSE',
            'Flux interceptor must return a Response',
            call.mayHaveExecuted,
          );
        }
        return response;
      } finally {
        completion.abort();
      }
    },
    close() {
      lifetime.abort();
      native.close();
    },
  };
}
