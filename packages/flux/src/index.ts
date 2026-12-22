import { Buffer } from 'node:buffer';
import { createRequire } from 'node:module';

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
  body: Buffer;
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
  NativeClient: new (options: FluxClientOptions) => NativeClient;
  NativeCancellation: new () => NativeCancellation;
}

const require = createRequire(import.meta.url);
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

function validateRequest(request: Request, origin: string, credentials: RequestCredentials) {
  if (!(request instanceof Request)) {
    throw new FluxError('INVALID_REQUEST', 'Flux requires a Request');
  }
  const url = new URL(request.url);
  if (url.origin !== origin || url.username || url.password) {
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
  if (!request.body) return Buffer.alloc(0);
  if (request.bodyUsed || request.body.locked) {
    throw new FluxError('INVALID_REQUEST', 'Flux requires an unread request body');
  }
  const reader = request.body.getReader();
  const stop = () => {
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener('abort', stop, { once: true });
  try {
    let buffer = Buffer.alloc(0);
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
    return new Response(bodyless ? null : new Uint8Array(response.body), {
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

/** Create an HTTP client with bounded response buffering and verified TLS for one origin. */
export function createFluxClient(options: FluxClientOptions): FluxClient {
  for (const field of numericOptions) {
    const value = options[field];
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
    native = new addon.NativeClient(options);
  } catch (error) {
    throw new FluxError(
      'INVALID_CONFIGURATION',
      error instanceof Error ? error.message : 'Invalid Flux configuration',
    );
  }
  const origin = new URL(options.origin).origin;
  const credentials = new Request(origin).credentials;
  const lifetime = new AbortController();
  let active = 0;

  return {
    async fetch(input: string | URL | Request, init?: RequestInit) {
      let request: Request;
      if (typeof input === 'string' || input instanceof URL) {
        try {
          request = new Request(new URL(input, origin), {
            ...init,
            redirect: init?.redirect ?? 'error',
          });
        } catch {
          throw new FluxError('INVALID_REQUEST', 'Flux could not create the request');
        }
      } else {
        request = input;
      }
      validateRequest(request, origin, credentials);
      if (lifetime.signal.aborted || request.signal.aborted) {
        throw new FluxError('ABORTED', 'Flux request was cancelled');
      }
      if (active >= native.maxInFlight) {
        throw new FluxError('RESOURCE_LIMIT', 'Flux request concurrency limit reached');
      }
      active += 1;
      const cancellation = new addon.NativeCancellation();
      const timeout = new AbortController();
      const expiresAt = performance.now() + native.totalTimeoutMs;
      const timer = setTimeout(() => timeout.abort(), native.totalTimeoutMs);
      const signal = AbortSignal.any([request.signal, lifetime.signal, timeout.signal]);
      const stop = () => cancellation.cancel();
      signal.addEventListener('abort', stop, { once: true });
      const checkDeadline = () => {
        if (timeout.signal.aborted || performance.now() >= expiresAt) {
          throw new FluxError('TIMEOUT', 'Flux request exceeded its deadline');
        }
        if (signal.aborted) throw new FluxError('ABORTED', 'Flux request was cancelled');
      };
      try {
        const body = await readRequestBody(request, native.maxRequestBytes, signal, checkDeadline);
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
        const mayHaveExecuted = !['GET', 'HEAD', 'OPTIONS', 'TRACE'].includes(request.method);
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
    },
    close() {
      lifetime.abort();
      native.close();
    },
  };
}
