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

export type FluxTlsProvider = 'aws-lc' | 'openssl';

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
  /** Cryptography provider for this client. Defaults to `aws-lc`. */
  tlsProvider?: FluxTlsProvider;
  onRequest?: FluxRequestHook;
  onResponse?: FluxResponseHook;
  onError?: FluxErrorHook;
  /** Client-local interceptors, with the first registered interceptor outermost. */
  interceptors?: readonly (FluxInterceptor | FluxInterceptorHooks)[];
}

/** A direct request transport for Node and Bun. */
export interface FluxClient {
  /** Send a path or URL with redirects disabled by default. */
  fetch(input: string | URL, init?: RequestInit): Promise<Response>;
  /** Send a prebuilt request with `redirect: 'error'`. */
  fetch(request: Request): Promise<Response>;
  /** Send an HTTP request and return its bounded, complete response. */
  request(input: string | URL, init?: FluxRequestInit): Promise<FluxResponse>;
  close(): void;
}

export interface FluxRequestInit {
  method?: string;
  headers?: HeadersInit;
  body?: BodyInit | null;
  signal?: AbortSignal | null;
}

export interface FluxResponse {
  readonly status: number;
  readonly ok: boolean;
  readonly headers: Headers;
  readonly body: Buffer;
  text(): string;
  json<T = unknown>(): T;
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
  headers: { name: string; value: string }[];
  body: Buffer<ArrayBuffer>;
}

interface NativeOutcome {
  response?: NativeResponse;
  failure?: { code: string; message: string; mayHaveExecuted: boolean };
}

interface NativeClient {
  readonly maxRequestBytes: number;
  readonly maxInFlight: number;
  readonly totalTimeoutMs: number;
  send(
    request: { method: string; url: string; headers: NativeHeader[]; body: Buffer },
    cancel: NativeCancellation,
  ): Promise<NativeOutcome>;
  sendGet(url: string): Promise<NativeOutcome>;
  close(): void;
}

interface NativeAddon {
  NativeClient: new (
    options: Omit<FluxClientOptions, 'interceptors' | 'onRequest' | 'onResponse' | 'onError'>,
  ) => NativeClient;
  NativeCancellation: new () => NativeCancellation;
}

interface InterceptedCall {
  callerSignal: AbortSignal;
  mayHaveExecuted: boolean;
}

type Dispatch = (request: Request, call: InterceptedCall) => Promise<Response>;

interface DispatchBody {
  body: Buffer;
  headers: NativeHeader[];
}

interface DispatchRequest {
  method: string;
  url: string;
  signal?: AbortSignal | null;
  prepare(signal: AbortSignal, checkDeadline: () => void): DispatchBody | Promise<DispatchBody>;
}

const require = createRequire(import.meta.url);
const emptyBody = Buffer.alloc(0);
const methodToken = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const normalizedMethods = new Set(['DELETE', 'GET', 'HEAD', 'OPTIONS', 'POST', 'PUT', 'PATCH']);
export const defaultMaxResponseBytes = 8 * 1024 * 1024;
let textDecoder: TextDecoder | undefined;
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

function normalizeDirectInit(
  init: FluxRequestInit | undefined,
): FluxRequestInit & { method: string } {
  if (
    init &&
    Object.keys(init).some(
      (key) => key !== 'method' && key !== 'headers' && key !== 'body' && key !== 'signal',
    )
  ) {
    throw new FluxError('UNSUPPORTED_CAPABILITY', 'Flux does not support these request options');
  }
  const { method = 'GET', headers, body, signal } = init ?? {};
  if (typeof method !== 'string' || !methodToken.test(method)) {
    throw new FluxError('INVALID_REQUEST', 'Invalid Flux request method');
  }
  const upper = method.toUpperCase();
  if (upper === 'CONNECT' || upper === 'TRACE' || upper === 'TRACK') {
    throw new FluxError('POLICY_VIOLATION', 'Request method is disabled');
  }
  if (body != null && (upper === 'GET' || upper === 'HEAD')) {
    throw new FluxError('INVALID_REQUEST', 'GET and HEAD requests cannot include a body');
  }
  if (signal != null && !(signal instanceof AbortSignal)) {
    throw new FluxError('INVALID_REQUEST', 'Flux requires an AbortSignal');
  }
  return { method: normalizedMethods.has(upper) ? upper : method, headers, body, signal };
}

function createDirectWebRequest(
  input: string | URL,
  origin: string,
  init: FluxRequestInit,
): Request {
  const options: RequestInit & { duplex?: 'half' } = { ...init };
  if (init.body instanceof ReadableStream) options.duplex = 'half';
  return createRequest(input, origin, options);
}

export function createDirectRequest(
  input: string | URL,
  origin: string,
  init?: FluxRequestInit,
): Request {
  return createDirectWebRequest(input, origin, normalizeDirectInit(init));
}

export function isSafeMethod(method: string): boolean {
  return ['GET', 'HEAD', 'OPTIONS', 'TRACE'].includes(method);
}

export function validateRequest(request: Request, origin: string, credentials: RequestCredentials) {
  if (!(request instanceof Request)) {
    throw new FluxError('INVALID_REQUEST', 'Flux requires a Request');
  }
  checkOrigin(new URL(request.url), origin);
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

function checkOrigin(url: URL, origin: string) {
  if (url.protocol !== 'https:' || url.origin !== origin || url.username || url.password) {
    throw new FluxError('POLICY_VIOLATION', 'Flux requests must use the configured HTTPS origin');
  }
}

function resolveDirectUrl(input: string | URL, origin: string): string {
  let url: URL;
  try {
    url = new URL(input, origin);
  } catch {
    throw new FluxError('INVALID_REQUEST', 'Flux could not create the request');
  }
  checkOrigin(url, origin);
  return url.href;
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

function directHeaders(input: HeadersInit | undefined): NativeHeader[] {
  if (input === undefined) return [];
  try {
    const entries = Array.isArray(input)
      ? input
      : input !== null &&
          (Object.getPrototypeOf(input) === Object.prototype ||
            Object.getPrototypeOf(input) === null)
        ? Object.entries(input)
        : undefined;
    if (!entries) return requestHeaders(new Headers(input));
    return entries.map((entry) => {
      if (
        !Array.isArray(entry) ||
        entry.length !== 2 ||
        typeof entry[0] !== 'string' ||
        typeof entry[1] !== 'string' ||
        !methodToken.test(entry[0])
      ) {
        throw new FluxError('INVALID_REQUEST', 'Invalid Flux request header');
      }
      const value = entry[1].replace(/^[\t ]+|[\t ]+$/g, '');
      if (value.includes('\0') || value.includes('\r') || value.includes('\n')) {
        throw new FluxError('INVALID_REQUEST', 'Invalid Flux request header value');
      }
      return encodeHeader(entry[0].toLowerCase(), value);
    });
  } catch (error) {
    if (error instanceof FluxError) throw error;
    throw new FluxError('INVALID_REQUEST', 'Invalid Flux request headers');
  }
}

function directBody(
  body: string | ArrayBuffer | ArrayBufferView | null | undefined,
  limit: number,
): Buffer {
  if (body == null) return emptyBody;
  const length = typeof body === 'string' ? Buffer.byteLength(body) : body.byteLength;
  if (length > limit) {
    throw new FluxError('RESOURCE_LIMIT', 'Flux request body exceeds its byte limit');
  }
  try {
    if (typeof body === 'string') return Buffer.from(body);
    if (body instanceof ArrayBuffer) return Buffer.from(body);
    if (!(body.buffer instanceof ArrayBuffer)) {
      throw new FluxError('INVALID_REQUEST', 'Flux request body requires an ArrayBuffer');
    }
    return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  } catch (error) {
    if (error instanceof FluxError) throw error;
    throw new FluxError('INVALID_REQUEST', 'Flux could not read the request body');
  }
}
async function readBody(
  message: Request | Response,
  kind: 'request' | 'response',
  limit: number,
  signal: AbortSignal,
  checkDeadline: () => void,
): Promise<Buffer> {
  if (!message.body) return emptyBody;
  const errorCode = kind === 'request' ? 'INVALID_REQUEST' : 'INVALID_RESPONSE';
  if (message.bodyUsed || message.body.locked) {
    throw new FluxError(errorCode, `Flux requires an unread ${kind} body`);
  }
  const reader = message.body.getReader();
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
        throw new FluxError(errorCode, `Flux ${kind} body chunks must be bytes`);
      }
      if (value.byteLength > limit - length) {
        throw new FluxError('RESOURCE_LIMIT', `Flux ${kind} body exceeds its byte limit`);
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
    throw new FluxError(errorCode, `Flux could not read the ${kind} body`);
  } finally {
    signal.removeEventListener('abort', stop);
    reader.releaseLock();
  }
}

function nativeResponseHeaders(response: NativeResponse): Headers {
  const headers = new Headers();
  for (const header of response.headers) headers.append(header.name, header.value);
  return headers;
}

function responseHasNoBody(method: string, status: number): boolean {
  return method === 'HEAD' || status === 204 || status === 205 || status === 304;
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
    const headers = nativeResponseHeaders(response);
    const bodyless = responseHasNoBody(method, response.status);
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

function makeFluxResponse(status: number, body: Buffer, readHeaders: () => Headers): FluxResponse {
  let headers: Headers | undefined;
  function text() {
    textDecoder ??= new TextDecoder();
    return textDecoder.decode(body);
  }
  return {
    status,
    ok: status >= 200 && status < 300,
    body,
    get headers() {
      headers ??= readHeaders();
      return headers;
    },
    text,
    json<T>() {
      return JSON.parse(text()) as T;
    },
  };
}

function makeDirectResponse(
  response: NativeResponse,
  method: string,
  mayHaveExecuted: boolean,
): FluxResponse {
  if (response.status < 200 || response.status > 599) {
    throw new FluxError(
      'INVALID_RESPONSE',
      'Flux received an unsupported HTTP status',
      mayHaveExecuted,
    );
  }
  const body = responseHasNoBody(method, response.status) ? emptyBody : response.body;
  return makeFluxResponse(response.status, body, () => nativeResponseHeaders(response));
}

function readOutcome(
  { response, failure }: NativeOutcome,
  mayHaveExecuted: boolean,
  timedOut = false,
): NativeResponse {
  if (failure) {
    if (failure.code === 'ABORTED' && timedOut) {
      throw new FluxError('TIMEOUT', 'Flux request exceeded its deadline', failure.mayHaveExecuted);
    }
    throw new FluxError(failure.code, failure.message, failure.mayHaveExecuted);
  }
  if (!response) {
    throw new FluxError('INVALID_RESPONSE', 'Flux received no response', mayHaveExecuted);
  }
  return response;
}

function nativeRejection(mayHaveExecuted: boolean): FluxError {
  return mayHaveExecuted
    ? new FluxError('OUTCOME_UNKNOWN', 'Flux request outcome is unknown', true)
    : new FluxError('NETWORK', 'Flux request failed');
}

export async function toFluxResponse(
  response: Response,
  limit: number,
  signal?: AbortSignal,
): Promise<FluxResponse> {
  // An interceptor can return a synthetic stream. Keep the same bounded consumption
  // as native responses and stop reading it when the caller is cancelled.
  const activeSignal = signal ?? new AbortController().signal;
  const checkCancelled = () => {
    if (activeSignal.aborted) throw new FluxError('ABORTED', 'Flux request was cancelled');
  };
  checkCancelled();
  const body = await readBody(response, 'response', limit, activeSignal, checkCancelled);
  return makeFluxResponse(response.status, body, () => response.headers);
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
  const { interceptors = [], onRequest, onResponse, onError, ...transportOptions } = options;
  const chain = compileInterceptors(interceptors, { onRequest, onResponse, onError });
  const { tlsProvider } = transportOptions;
  if (tlsProvider !== undefined && tlsProvider !== 'aws-lc' && tlsProvider !== 'openssl') {
    throw new FluxError('INVALID_CONFIGURATION', 'Invalid Flux option tlsProvider');
  }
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
  const maxResponseBytes = transportOptions.maxResponseBytes ?? defaultMaxResponseBytes;
  let credentials: RequestCredentials | undefined;
  const lifetime = new AbortController();
  let active = 0;

  function checkRequest(request: Request, callerSignal?: AbortSignal) {
    credentials ??= new Request(origin).credentials;
    validateRequest(request, origin, credentials);
    if (lifetime.signal.aborted || request.signal.aborted || callerSignal?.aborted) {
      throw new FluxError('ABORTED', 'Flux request was cancelled');
    }
  }

  function checkAdmission() {
    if (active >= maxInFlight) {
      throw new FluxError('RESOURCE_LIMIT', 'Flux request concurrency limit reached');
    }
  }

  async function dispatchGet(url: string): Promise<FluxResponse> {
    checkAdmission();
    if (lifetime.signal.aborted) {
      throw new FluxError('ABORTED', 'Flux request was cancelled');
    }
    active += 1;
    try {
      let pending: Promise<NativeOutcome>;
      try {
        pending = native.sendGet(url);
      } catch {
        throw new FluxError('INVALID_REQUEST', 'Flux could not dispatch the request');
      }
      let outcome: NativeOutcome;
      try {
        outcome = await pending;
      } catch {
        throw nativeRejection(false);
      }
      return makeDirectResponse(readOutcome(outcome, false), 'GET', false);
    } finally {
      active -= 1;
    }
  }

  async function dispatch<T>(
    request: DispatchRequest,
    finish: (response: NativeResponse, method: string, mayHaveExecuted: boolean) => T,
    call?: InterceptedCall,
  ): Promise<T> {
    checkAdmission();
    const cancellation = new addon.NativeCancellation();
    const timeout = new AbortController();
    const expiresAt = performance.now() + totalTimeoutMs;
    const signals = [lifetime.signal, timeout.signal];
    if (request.signal) signals.push(request.signal);
    if (call) signals.push(call.callerSignal);
    const signal = AbortSignal.any(signals);
    const timer = setTimeout(() => timeout.abort(), totalTimeoutMs);
    const stop = () => cancellation.cancel();
    signal.addEventListener('abort', stop, { once: true });
    active += 1;
    const checkDeadline = () => {
      if (timeout.signal.aborted || performance.now() >= expiresAt) {
        throw new FluxError('TIMEOUT', 'Flux request exceeded its deadline');
      }
      if (signal.aborted) throw new FluxError('ABORTED', 'Flux request was cancelled');
    };
    const mayHaveExecuted = !isSafeMethod(request.method);
    if (call) call.mayHaveExecuted = mayHaveExecuted;
    try {
      checkDeadline();
      const prepared = request.prepare(signal, checkDeadline);
      const { body, headers } = prepared instanceof Promise ? await prepared : prepared;
      checkDeadline();
      let pending: Promise<NativeOutcome>;
      try {
        pending = native.send(
          { method: request.method, url: request.url, headers, body },
          cancellation,
        );
      } catch {
        throw new FluxError('INVALID_REQUEST', 'Flux could not dispatch the request');
      }
      let outcome: NativeOutcome;
      try {
        outcome = await pending;
      } catch {
        throw nativeRejection(mayHaveExecuted);
      }
      return finish(
        readOutcome(outcome, mayHaveExecuted, timeout.signal.aborted),
        request.method,
        mayHaveExecuted,
      );
    } finally {
      signal.removeEventListener('abort', stop);
      clearTimeout(timer);
      active -= 1;
    }
  }

  function dispatchWeb(request: Request, call?: InterceptedCall): Promise<Response> {
    return dispatch(
      {
        method: request.method,
        url: request.url,
        signal: request.signal,
        prepare(signal, checkDeadline) {
          if (request.body === null && (request.method === 'GET' || request.method === 'HEAD')) {
            return { body: emptyBody, headers: requestHeaders(request.headers) };
          }
          return readBody(request, 'request', maxRequestBytes, signal, checkDeadline).then(
            (body) => ({
              body,
              headers: requestHeaders(request.headers),
            }),
          );
        },
      },
      makeResponse,
      call,
    );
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
        dispatchWeb,
      )
    : undefined;

  async function dispatchIntercepted(
    handler: Dispatch,
    request: Request,
    observed?: Pick<InterceptedCall, 'mayHaveExecuted'>,
  ): Promise<Response> {
    const completion = new AbortController();
    const call = {
      callerSignal: AbortSignal.any([request.signal, completion.signal]),
      mayHaveExecuted: false,
    };
    try {
      const response = await handler(request, call);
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
      if (observed) observed.mayHaveExecuted = call.mayHaveExecuted;
      completion.abort();
    }
  }

  async function requestWithOptions(input: string | URL, options?: FluxRequestInit) {
    const init = normalizeDirectInit(options);
    if (lifetime.signal.aborted || init.signal?.aborted) {
      throw new FluxError('ABORTED', 'Flux request was cancelled');
    }
    const { body, headers, method, signal } = init;
    const direct =
      body == null ||
      typeof body === 'string' ||
      body instanceof ArrayBuffer ||
      ArrayBuffer.isView(body);
    if (intercept || !direct) {
      const deadline = AbortSignal.timeout(totalTimeoutMs);
      const abort = AbortSignal.any(
        signal ? [lifetime.signal, deadline, signal] : [lifetime.signal, deadline],
      );
      const request = createDirectWebRequest(input, origin, { ...init, signal: abort });
      const observed = { mayHaveExecuted: !isSafeMethod(method) };
      let response: Response;
      checkRequest(request);
      try {
        response = intercept
          ? await dispatchIntercepted(intercept, request, observed)
          : await dispatchWeb(request);
      } catch (error) {
        if (deadline.aborted && error instanceof FluxError && error.code === 'ABORTED') {
          throw new FluxError(
            'TIMEOUT',
            'Flux request exceeded its deadline',
            error.mayHaveExecuted,
          );
        }
        throw error;
      }
      try {
        return await toFluxResponse(response, maxResponseBytes, abort);
      } catch (error) {
        if (error instanceof FluxError) {
          if (deadline.aborted && error.code === 'ABORTED') {
            throw new FluxError(
              'TIMEOUT',
              'Flux request exceeded its deadline',
              observed.mayHaveExecuted,
            );
          }
          if (observed.mayHaveExecuted && !error.mayHaveExecuted) {
            throw new FluxError(error.code, error.message, true);
          }
        }
        throw error;
      }
    }

    return dispatch(
      {
        method,
        url: resolveDirectUrl(input, origin),
        signal,
        prepare() {
          const wireHeaders = directHeaders(headers);
          if (
            typeof body === 'string' &&
            !wireHeaders.some((header) => header.name === 'content-type')
          ) {
            wireHeaders.push(encodeHeader('content-type', 'text/plain;charset=UTF-8'));
          }
          return { body: directBody(body, maxRequestBytes), headers: wireHeaders };
        },
      },
      makeDirectResponse,
    );
  }

  const client: FluxClient = {
    async fetch(input: string | URL | Request, init?: RequestInit) {
      const request =
        typeof input === 'string' || input instanceof URL
          ? createRequest(input, origin, init)
          : input;
      checkRequest(request);
      return intercept ? dispatchIntercepted(intercept, request) : dispatchWeb(request);
    },
    request(input, options) {
      if (intercept || options !== undefined) return requestWithOptions(input, options);
      try {
        if (lifetime.signal.aborted) {
          throw new FluxError('ABORTED', 'Flux request was cancelled');
        }
        const url = resolveDirectUrl(input, origin);
        return dispatchGet(url);
      } catch (error) {
        return Promise.reject(error);
      }
    },
    close() {
      lifetime.abort();
      native.close();
    },
  };
  return client;
}
