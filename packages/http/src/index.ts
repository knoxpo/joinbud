/** Continue the interceptor chain with a standard Request. */
export type HttpNext = (request: Request) => Promise<Response>;
/** Inspect or replace a request and optionally inspect its response. */
export type HttpInterceptor = (request: Request, next: HttpNext) => Promise<Response>;

/** Configuration belonging to one application or server request owner. */
export interface HttpClientOptions {
  /** Absolute origin and path base for local request targets. */
  baseUrl: string | URL;
  /** Request-local default headers, evaluated separately for each call. */
  headers?: () => HeadersInit;
  /** Outermost-first interceptors private to this client. */
  interceptors?: readonly HttpInterceptor[];
  /** Optional fetch implementation for server adapters and tests. */
  fetch?: (request: Request) => Promise<Response>;
}
/** Standard fetch options with a required typed response decoder.
 * @typeParam T - Output of the decoder. */
export interface HttpOptions<T> extends RequestInit {
  /** Validate or decode a successful response.
   * @param response - Successful HTTP response, with its body still available. */
  decode(response: Response): T | Promise<T>;
}
/** Per-owner fetch client with explicit response handling. */
export interface HttpClient {
  /** Send one request with cancellation and caller-supplied decoding.
   * @typeParam T - Value returned by the decoder.
   * @param path - Same-origin URL relative to the configured base.
   * @param options - Standard fetch options and typed decoder.
   * @returns The decoded response, rejecting on HTTP or transport errors. */
  request<T>(path: string, options: HttpOptions<T>): Promise<T>;
}
/** Create an isolated client. No request or header state is stored globally.
 * @param options - Origin, request-local headers, middleware and transport.
 * @returns A client for the configured origin. */
export function createHttpClient(options: HttpClientOptions): HttpClient {
  const base = new URL(options.baseUrl);
  const transport = options.fetch ?? ((request: Request) => fetch(request));
  const interceptors = [...(options.interceptors ?? [])];
  function local(url: URL) {
    if (
      url.origin !== base.origin ||
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password
    )
      throw Error('Expected an HTTP URL on this client origin');
  }
  local(base);
  const send = interceptors.reduceRight<HttpNext>(
    (next, intercept) => (request) => intercept(request, next),
    async (request) => {
      local(new URL(request.url));
      request.signal.throwIfAborted();
      return transport(new Request(request, { redirect: 'error' }));
    },
  );
  return {
    async request(path, { decode, ...init }) {
      const url = new URL(path, base);
      local(url);
      const headers = new Headers(options.headers?.());
      for (const [name, value] of new Headers(init.headers)) headers.set(name, value);
      const request = new Request(url, { ...init, headers, redirect: 'error' });
      request.signal.throwIfAborted();
      const response = await send(request);
      if (!response.ok) throw Error(`HTTP ${response.status} ${request.method} ${url.pathname}`);
      return decode(response);
    },
  };
}
