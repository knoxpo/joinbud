import {
  compileInterceptors,
  createDirectRequest,
  createFluxClient,
  createRequest,
  defaultMaxResponseBytes,
  type FluxClient,
  type FluxClientOptions,
  FluxError,
  type FluxErrorHook,
  type FluxInterceptor,
  type FluxInterceptorHooks,
  type FluxNext,
  type FluxRequestHook,
  type FluxRequestInit,
  type FluxResponse,
  type FluxResponseHook,
  isSafeMethod,
  toFluxResponse,
  validateRequest,
} from './client.ts';

export interface FluxClusterContext<Name extends string = string> {
  readonly client: Name;
}

/** A cluster-wide hook with the name of the target client. */
export type FluxClusterInterceptor<Name extends string = string> = (
  request: Request,
  next: FluxNext,
  context: FluxClusterContext<Name>,
) => Response | Promise<Response>;

export type FluxClusterRequestHook<Name extends string = string> = (
  request: Request,
  context: FluxClusterContext<Name>,
) => ReturnType<FluxRequestHook>;

export type FluxClusterResponseHook<Name extends string = string> = (
  response: Response,
  request: Request,
  context: FluxClusterContext<Name>,
) => ReturnType<FluxResponseHook>;

export type FluxClusterErrorHook<Name extends string = string> = (
  error: unknown,
  request: Request,
  context: FluxClusterContext<Name>,
) => ReturnType<FluxErrorHook>;

export interface FluxClusterInterceptorHooks<Name extends string = string> {
  onRequest?: FluxClusterRequestHook<Name>;
  onResponse?: FluxClusterResponseHook<Name>;
  onError?: FluxClusterErrorHook<Name>;
}

export interface FluxClusterOptions<Name extends string> {
  clients: Readonly<Record<Name, FluxClientOptions>>;
  onRequest?: FluxClusterRequestHook<NoInfer<Name>>;
  onResponse?: FluxClusterResponseHook<NoInfer<Name>>;
  onError?: FluxClusterErrorHook<NoInfer<Name>>;
  /** Run before each target client's own interceptors. */
  interceptors?: readonly (
    | FluxClusterInterceptor<NoInfer<Name>>
    | FluxClusterInterceptorHooks<NoInfer<Name>>
  )[];
  maxInFlight?: number;
  maxQueued?: number;
  maxSubscribersPerRequest?: number;
}

export interface FluxScopeOptions<Name extends string> {
  headersByClient?: Readonly<Partial<Record<Name, HeadersInit>>>;
}

export interface FluxScopedRequestInit extends RequestInit {
  /** Opt in on a read that can share its response with equivalent callers in the scope. */
  share?: 'in-flight';
  /** Per-caller deadline in milliseconds, including time in the queue. */
  timeoutMs?: number;
}

export interface FluxScopedDirectRequestInit
  extends FluxRequestInit,
    Pick<FluxScopedRequestInit, 'share' | 'timeoutMs'> {}

export interface FluxScope<Name extends string> {
  fetch(name: Name, input: string | URL, init?: FluxScopedRequestInit): Promise<Response>;
  request(
    name: Name,
    input: string | URL,
    init?: FluxScopedDirectRequestInit,
  ): Promise<FluxResponse>;
  close(): void;
}

export interface FluxCluster<Name extends string> {
  scope(options?: FluxScopeOptions<Name>): FluxScope<Name>;
  close(): void;
}

interface Service {
  client: FluxClient;
  origin: string;
  credentials: RequestCredentials;
  maxInFlight: number;
  maxResponseBytes: number;
  timeoutMs: number;
  hasInterceptors: boolean;
  active: number;
}

interface Subscriber {
  expireIfDue(now: number): void;
  resolve(response: Response): Promise<void> | undefined;
  reject(error: unknown): void;
}

type ReadResponse<Result> = (
  response: Response,
  limit: number,
  cancellationSignal: () => AbortSignal,
) => Result | Promise<Result>;

interface Job {
  service: Service;
  request: Request;
  abort: AbortController;
  subscribers: Set<Subscriber>;
  shared?: Set<Job>;
  started: boolean;
}

function validLimit(value: number, minimum = 1): boolean {
  return Number.isSafeInteger(value) && value >= minimum && value <= 2_147_483_647;
}

function readHeaders(init: HeadersInit | undefined, code: string): Headers {
  try {
    return new Headers(init);
  } catch {
    throw new FluxError(code, 'Invalid Flux headers');
  }
}

function canShare(service: Service, request: Request, overrides: Headers): boolean {
  return (
    !service.hasInterceptors &&
    (request.method === 'GET' || request.method === 'HEAD') &&
    !['authorization', 'cookie', 'proxy-authorization'].some((header) => overrides.has(header))
  );
}

function equivalent(first: Request, second: Request): boolean {
  if (
    first.method !== second.method ||
    first.url !== second.url ||
    first.mode !== second.mode ||
    first.referrer !== second.referrer
  ) {
    return false;
  }
  // The remaining response-affecting Request options have fixed supported values.
  const left = [...first.headers];
  const right = [...second.headers];
  return (
    left.length === right.length &&
    left.every(([name, value], index) => name === right[index][0] && value === right[index][1])
  );
}

function bindClusterHooks<Name extends string>(
  { onRequest, onResponse, onError }: FluxClusterInterceptorHooks<Name>,
  context: FluxClusterContext<Name>,
): FluxInterceptorHooks {
  return {
    onRequest: onRequest && ((request) => onRequest(request, context)),
    onResponse: onResponse && ((response, request) => onResponse(response, request, context)),
    onError: onError && ((error, request) => onError(error, request, context)),
  };
}

/** Owns a bounded queue and a reusable Flux client for each named API. */
export function createFluxCluster<Name extends string>(
  options: FluxClusterOptions<Name>,
): FluxCluster<Name> {
  const {
    clients,
    interceptors: clusterInterceptors = [],
    onRequest: clusterOnRequest,
    onResponse: clusterOnResponse,
    onError: clusterOnError,
    maxInFlight = 16,
    maxQueued = 64,
    maxSubscribersPerRequest = 32,
  } = options;
  if (
    !validLimit(maxInFlight) ||
    !validLimit(maxQueued, 0) ||
    !validLimit(maxSubscribersPerRequest)
  ) {
    throw new FluxError('INVALID_CONFIGURATION', 'Invalid Flux cluster limits');
  }

  const services = new Map<string, Service>();
  try {
    for (const name of Object.keys(clients) as Name[]) {
      const {
        interceptors: clientInterceptors = [],
        onRequest,
        onResponse,
        onError,
        ...settings
      } = clients[name];
      const limit = settings.maxInFlight ?? maxInFlight;
      const timeoutMs = settings.totalTimeoutMs ?? 30_000;
      const context = Object.freeze({ client: name });
      const sharedInterceptors = clusterInterceptors.map<FluxInterceptor | FluxInterceptorHooks>(
        (interceptor) =>
          typeof interceptor === 'function'
            ? (request, next) => interceptor(request, next, context)
            : bindClusterHooks(interceptor, context),
      );
      const interceptors = [
        ...compileInterceptors(
          sharedInterceptors,
          bindClusterHooks(
            {
              onRequest: clusterOnRequest,
              onResponse: clusterOnResponse,
              onError: clusterOnError,
            },
            context,
          ),
        ),
        ...compileInterceptors(clientInterceptors, { onRequest, onResponse, onError }),
      ];
      const client = createFluxClient({
        ...settings,
        maxInFlight: limit,
        totalTimeoutMs: timeoutMs,
        interceptors,
      });
      const origin = new URL(settings.origin).origin;
      services.set(name, {
        client,
        origin,
        credentials: new Request(origin).credentials,
        maxInFlight: limit,
        maxResponseBytes: settings.maxResponseBytes ?? defaultMaxResponseBytes,
        timeoutMs,
        hasInterceptors: interceptors.length > 0,
        active: 0,
      });
    }
  } catch (error) {
    for (const service of services.values()) service.client.close();
    throw error;
  }

  const lifetime = new AbortController();
  const queue: Job[] = [];
  let active = 0;

  function canDispatch(service: Service): boolean {
    return active < maxInFlight && service.active < service.maxInFlight;
  }

  function expireSubscribers(job: Job) {
    const now = performance.now();
    for (const subscriber of job.subscribers) subscriber.expireIfDue(now);
  }

  function drain() {
    while (!lifetime.signal.aborted && active < maxInFlight) {
      // A busy service should not hold up queued work for an idle service.
      const index = queue.findIndex((job) => canDispatch(job.service));
      if (index < 0) break;
      const [job] = queue.splice(index, 1);
      void dispatch(job);
    }
  }

  async function dispatch(job: Job) {
    expireSubscribers(job);
    if (job.subscribers.size === 0) return;
    job.started = true;
    active += 1;
    job.service.active += 1;
    try {
      const response = await job.service.client.fetch(job.request);
      expireSubscribers(job);
      const shared = job.subscribers.size > 1;
      const unshareable =
        shared &&
        (response.headers.has('set-cookie') ||
          response.headers
            .get('vary')
            ?.split(',')
            .some((value) => value.trim() === '*'));
      const copy = shared && !unshareable;
      const body = copy && response.body !== null ? await response.arrayBuffer() : null;
      job.shared?.delete(job);

      let deliveries: Promise<void>[] | undefined;
      let first = true;
      for (const subscriber of job.subscribers) {
        if (unshareable && !first) {
          subscriber.reject(new FluxError('POLICY_VIOLATION', 'This response cannot be shared'));
          continue;
        }
        first = false;
        const output = copy
          ? new Response(body, {
              status: response.status,
              statusText: response.statusText,
              headers: response.headers,
            })
          : response;
        const delivery = subscriber.resolve(output);
        if (delivery) {
          deliveries ??= [];
          deliveries.push(delivery);
        }
      }
      if (deliveries) await Promise.all(deliveries);
    } catch (error) {
      expireSubscribers(job);
      for (const subscriber of job.subscribers) subscriber.reject(error);
    } finally {
      job.shared?.delete(job);
      job.service.active -= 1;
      active -= 1;
      drain();
    }
  }

  function subscribe<Result>(
    job: Job,
    signal: AbortSignal,
    timeoutMs: number,
    readResponse: ReadResponse<Result>,
  ): Promise<Result> {
    if (signal.aborted) throw new FluxError('ABORTED', 'Flux request was cancelled');
    return new Promise((resolve, reject) => {
      const expiresAt = performance.now() + timeoutMs;
      let reading: AbortController | undefined;
      const cleanup = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        job.subscribers.delete(subscriber);
      };
      const stillWaiting = () => {
        if (job.subscribers.has(subscriber) && performance.now() >= expiresAt) expire();
        return job.subscribers.has(subscriber);
      };
      const fulfill = (value: Result) => {
        cleanup();
        resolve(value);
      };
      const failRead = (error: unknown) => {
        if (!stillWaiting()) return;
        subscriber.reject(
          error instanceof FluxError && !error.mayHaveExecuted && possibleWrite()
            ? new FluxError(error.code, error.message, true)
            : error,
        );
      };
      const subscriber: Subscriber = {
        expireIfDue(now) {
          if (now >= expiresAt) expire();
        },
        resolve(response) {
          if (!stillWaiting()) return;
          const result = readResponse(response, job.service.maxResponseBytes, () => {
            reading ??= new AbortController();
            return reading.signal;
          });
          if (result instanceof Promise) {
            return result.then((value) => {
              if (stillWaiting()) fulfill(value);
            }, failRead);
          }
          fulfill(result);
        },
        reject(error) {
          cleanup();
          reject(error);
        },
      };
      const possibleWrite = () => job.service.hasInterceptors || !isSafeMethod(job.request.method);
      const cancel = (code: 'ABORTED' | 'TIMEOUT', message: string) => {
        subscriber.reject(new FluxError(code, message, job.started && possibleWrite()));
        reading?.abort();
        if (job.subscribers.size > 0) return;
        job.shared?.delete(job);
        if (job.started) {
          job.abort.abort();
        } else {
          const index = queue.indexOf(job);
          if (index >= 0) queue.splice(index, 1);
        }
      };
      const onAbort = () => cancel('ABORTED', 'Flux request was cancelled');
      const expire = () => cancel('TIMEOUT', 'Flux request exceeded its deadline');
      const timer = setTimeout(expire, timeoutMs);
      job.subscribers.add(subscriber);
      signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  return {
    scope({ headersByClient } = {}) {
      if (lifetime.signal.aborted) throw new FluxError('ABORTED', 'Flux cluster is closed');
      const headers = new Map<string, Headers>();
      for (const [name, init] of Object.entries<HeadersInit | undefined>(headersByClient ?? {})) {
        if (!services.has(name))
          throw new FluxError('INVALID_CONFIGURATION', 'Unknown Flux client');
        headers.set(name, readHeaders(init, 'INVALID_CONFIGURATION'));
      }
      const scope = new AbortController();
      const sharing = new Set<Job>();

      async function enqueue<Result>(
        name: Name,
        input: string | URL,
        { share, timeoutMs, ...init }: FluxScopedRequestInit = {},
        makeRequest: typeof createRequest,
        readResponse: ReadResponse<Result>,
      ): Promise<Result> {
        const service = services.get(name);
        if (!service) throw new FluxError('INVALID_REQUEST', 'Unknown Flux client');
        const deadline = timeoutMs ?? service.timeoutMs;
        if (!validLimit(deadline) || (share !== undefined && share !== 'in-flight')) {
          throw new FluxError('INVALID_REQUEST', 'Invalid Flux deadline or sharing mode');
        }
        let signal: AbortSignal;
        try {
          signal = AbortSignal.any([
            lifetime.signal,
            scope.signal,
            ...(init.signal == null ? [] : [init.signal]),
          ]);
        } catch {
          throw new FluxError('INVALID_REQUEST', 'Flux requires an AbortSignal');
        }
        if (signal.aborted) throw new FluxError('ABORTED', 'Flux request was cancelled');

        const abort = new AbortController();
        const overrides = readHeaders(init.headers, 'INVALID_REQUEST');
        const merged = new Headers(headers.get(name));
        for (const header of overrides.keys()) merged.delete(header);
        for (const [header, value] of overrides) merged.append(header, value);
        const request = makeRequest(input, service.origin, {
          ...init,
          headers: merged,
          signal: abort.signal,
        });
        validateRequest(request, service.origin, service.credentials);
        if (signal.aborted) throw new FluxError('ABORTED', 'Flux request was cancelled');

        const shared =
          share === 'in-flight' && canShare(service, request, overrides) ? sharing : undefined;
        if (shared) {
          for (const job of shared) {
            if (job.service !== service || !equivalent(job.request, request)) continue;
            expireSubscribers(job);
            if (job.subscribers.size === 0) continue;
            if (job.subscribers.size >= maxSubscribersPerRequest) {
              throw new FluxError('RESOURCE_LIMIT', 'Flux shared request subscriber limit reached');
            }
            return subscribe(job, signal, deadline, readResponse);
          }
        }

        const queued = !canDispatch(service);
        if (queued && queue.length >= maxQueued) {
          throw new FluxError('RESOURCE_LIMIT', 'Flux cluster queue is full');
        }
        const job: Job = {
          service,
          request,
          abort,
          subscribers: new Set(),
          shared,
          started: false,
        };
        const result = subscribe(job, signal, deadline, readResponse);
        shared?.add(job);
        if (queued) queue.push(job);
        else void dispatch(job);
        return result;
      }

      return {
        fetch(name, input, init) {
          return enqueue(name, input, init, createRequest, (response) => response);
        },
        request(name, input, init) {
          return enqueue(name, input, init, createDirectRequest, (response, limit, signal) =>
            toFluxResponse(response, limit, signal()),
          );
        },
        close() {
          scope.abort();
          headers.clear();
        },
      };
    },
    close() {
      lifetime.abort();
      for (const service of services.values()) service.client.close();
    },
  };
}
