import type { FeatureConfig, FeaturePolicy } from './config.js';
import { any, checkShape, integer, listOf, recordOf, text } from './definitions.js';
import { createDelivery } from './delivery.js';
import type { Features } from './engine.js';
import { Check, copyJson, type Issue } from './json.js';
import type { ApplyResult } from './project.js';
import { parseJson } from './schema.js';

/** Tells a provider that its result is no longer wanted. An `AbortSignal` has this shape. */
export interface Cancellation {
  /** Whether the work should stop. */
  readonly aborted: boolean;
}

/**
 * Changes of a project configuration relative to an exact revision. A patch with any other field
 * is not applied, because it may carry a restriction that this version does not know; the
 * complete configuration is loaded instead.
 */
export interface ConfigPatch {
  /** Discriminator. */
  readonly patch: true;
  /** Revision the changes apply to. With any other one in effect, everything is loaded again. */
  readonly baseRevision: number;
  /** Revision after the changes. */
  readonly revision: number;
  /** Policies to add or replace as a whole. */
  readonly set?: { readonly [key: string]: FeaturePolicy };
  /** Features whose policy is removed. */
  readonly remove?: readonly string[];
  /** New expiry. Without it, the configuration keeps its expiry. */
  readonly expiresAtMs?: number;
}

/** Source of configuration. What it returns is untrusted and validated by the engine. */
export interface ConfigurationProvider {
  /**
   * Fetch the complete configuration. Must settle in the end: add a timeout to the transport,
   * because nothing is retried while a load is under way.
   * @param cancellation - Becomes aborted when the connection closes.
   * @returns The configuration, or undefined when it has not changed since the last load with
   * the same `cancellation`, which identifies the connection.
   */
  load(cancellation: Cancellation): Promise<unknown>;
  /**
   * Receive configurations or patches as they are published. A provider that cannot recover
   * reports an error; the connection then subscribes again after a delay.
   * @param receive - Takes a complete configuration or a {@link ConfigPatch}.
   * @param onError - Takes the failure that ended the subscription.
   * @returns Ends the subscription.
   */
  subscribe?(receive: (update: unknown) => void, onError: (error: unknown) => void): () => void;
  /** Release resources. */
  close?(): void | Promise<void>;
}

/** Keeps the last accepted configuration across restarts. Use one per project, environment and tenant. */
export interface ConfigurationCache {
  /**
   * Read what was stored. Must settle in the end, like a load.
   * @returns The stored value, or undefined.
   */
  read(): Promise<unknown>;
  /**
   * Store a configuration each time a provider confirmed it.
   * @param entry - Plain JSON.
   */
  write(entry: CachedConfiguration): Promise<void>;
}

/** Stored configuration with the time it was last confirmed. */
export interface CachedConfiguration {
  /** When a provider last confirmed it, in Unix milliseconds. */
  readonly syncedAtMs: number;
  /** The configuration as it was accepted. */
  readonly config: unknown;
}

/** Why a connection is not up to date. */
export interface ConnectionProblem {
  /**
   * `transport`: the provider failed. `invalid`: the configuration has errors. `unsupported`: it
   * needs a newer version of this package. `scope-mismatch`: it is for another project,
   * environment, manifest or tenant. `expired`: it was accepted, but is past its expiry.
   * `behind`: the provider announced a newer revision than it delivers. `cache`: the cache
   * failed, which does not affect decisions.
   */
  readonly code:
    | 'transport'
    | 'invalid'
    | 'unsupported'
    | 'scope-mismatch'
    | 'expired'
    | 'behind'
    | 'cache';
  /** What the provider or the cache threw. */
  readonly error?: unknown;
  /** Validation problems. */
  readonly issues: readonly Issue[];
}

/** State of a connection. Decisions do not depend on it. */
export interface ConnectionStatus {
  /**
   * `initializing`: nothing accepted yet. `ready`: the last sync succeeded. `degraded`: the last
   * sync failed, or a newer revision is known to exist. `stale`: only a stored configuration is in effect, no sync succeeded for
   * `staleAfterMs`, or the configuration expired.
   */
  readonly state: 'initializing' | 'ready' | 'degraded' | 'stale' | 'closed';
  /** Revision last accepted or confirmed through this connection. */
  readonly revision?: number;
  /** When a provider last confirmed the configuration, in Unix milliseconds. */
  readonly syncedAtMs?: number;
  /** What went wrong last, until a sync succeeds. */
  readonly problem?: ConnectionProblem;
}

/** Timers and clock of the host. */
export interface ConnectionHost {
  /** Current time in Unix milliseconds. */
  now(): number;
  /**
   * Run something later.
   * @param run - What to run.
   * @param delayMs - Delay.
   * @returns Cancels it.
   */
  schedule(run: () => void, delayMs: number): () => void;
  /** Number from 0 up to 1, to spread clients out. */
  random(): number;
}

/** Settings of {@link connect}. */
export interface ConnectionOptions {
  /** Accept only this tenant's configuration. Without it, only project configuration. */
  readonly tenantId?: string;
  /** Load again after this time. Without it, only failures are retried. */
  readonly pollMs?: number;
  /** First delay after a failure; it doubles up to `maxRetryMs`. Default 1000. */
  readonly retryMs?: number;
  /** Longest delay after failures. Default 60000. */
  readonly maxRetryMs?: number;
  /** Report `stale` after this time without a successful sync. */
  readonly staleAfterMs?: number;
  /** Stored configuration to start from while the first load is under way. */
  readonly cache?: ConfigurationCache;
  /** Ignore a stored configuration that was confirmed longer ago than this. */
  readonly maxCacheAgeMs?: number;
  /** Clock and timers, for tests and unusual hosts. */
  readonly host?: ConnectionHost;
}

/** Link between a provider and an engine. */
export interface Connection {
  /** Current status. Its identity changes only when a field does. */
  readonly status: ConnectionStatus;
  /**
   * Settles when the first load has succeeded or, if it fails, when the cache has been read
   * too. Never rejects.
   */
  readonly settled: Promise<void>;
  /**
   * Observe the status.
   * @param listener - Receives each new status.
   * @returns Stops observing.
   */
  subscribe(listener: (status: ConnectionStatus) => void): () => void;
  /**
   * Load now, for example when a device comes back online. Joins a load that is under way.
   * @returns The status afterwards.
   */
  refresh(): Promise<ConnectionStatus>;
  /**
   * Stop. Results that arrive later are ignored. The engine keeps its configuration.
   * @returns Settles when the provider has closed.
   */
  close(): Promise<void>;
}

/** Timers of common hosts overflow beyond this delay and then fire at once. */
const longest = 2 ** 31 - 1;

const behindProblem: ConnectionProblem = Object.freeze({ code: 'behind', issues: [] });

interface Timers {
  setTimeout(run: () => void, delayMs: number): unknown;
  clearTimeout(timer: unknown): void;
}
const defaultHost: ConnectionHost = {
  now: Date.now,
  random: Math.random,
  schedule(run, delayMs) {
    const timers = globalThis as unknown as Timers;
    const timer = timers.setTimeout(run, delayMs);
    return () => timers.clearTimeout(timer);
  },
};

const isPatch = (update: unknown): update is { readonly patch: true } =>
  typeof update === 'object' && update !== null && (update as ConfigPatch).patch === true;

/** Check a patch. The policies in it are validated with the configuration it leads to. */
function readPatch(update: unknown): ConfigPatch | undefined {
  const check = new Check();
  const data = copyJson(update, '', check);
  const shape = {
    'patch!': any,
    'baseRevision!': integer(1),
    'revision!': integer(1),
    set: recordOf(any),
    remove: listOf(text),
    expiresAtMs: integer(0),
  };
  checkShape(data, '', shape, check);
  return check.count ? undefined : (data as unknown as ConfigPatch);
}

/** Build the configuration a patch leads to. The engine validates it like any other. */
function patched(base: FeatureConfig, patch: ConfigPatch): unknown {
  const features = new Map(Object.entries(base.features));
  for (const key of patch.remove ?? []) features.delete(key);
  for (const [key, policy] of Object.entries(patch.set ?? {})) features.set(key, policy);
  const { rollbackOf: _rollback, issuedAtMs: _issued, ...rest } = base;
  return {
    ...rest,
    revision: patch.revision,
    ...(patch.expiresAtMs === undefined ? {} : { expiresAtMs: patch.expiresAtMs }),
    features: Object.fromEntries(features),
  };
}

function problemOf(result: Exclude<ApplyResult, { ok: true }>): ConnectionProblem {
  const { issues } = result;
  const has = (code: Issue['code'], path?: string) =>
    issues.some((issue) => issue.code === code && (path === undefined || issue.path === path));
  if (result.code === 'scope-mismatch' || has('invalid-value', 'manifestId'))
    return { code: 'scope-mismatch', issues };
  return { code: has('unsupported-version') ? 'unsupported' : 'invalid', issues };
}

/**
 * Keep an engine supplied with configuration. Evaluation stays synchronous and local: the
 * connection only offers what it receives to the engine, which keeps the last good
 * configuration when an update is refused or the provider fails.
 *
 * Propagation takes time. A client that is offline does not learn of a new kill switch.
 * @param engine - Engine with a project.
 * @param provider - Source of configuration.
 * @param options - Polling, retries and cache.
 * @returns The connection, which has started loading.
 */
export function connect(
  engine: Pick<Features, 'apply' | 'config'>,
  provider: ConfigurationProvider,
  options: ConnectionOptions = {},
): Connection {
  const { tenantId, cache, pollMs, staleAfterMs, retryMs = 1_000, maxRetryMs = 60_000 } = options;
  const host = options.host ?? defaultHost;
  const cancellation = { aborted: false };
  const listeners = new Set<{ readonly call: (status: ConnectionStatus) => void }>();
  // Queued, so that a listener that causes another change does not put statuses out of order.
  const deliver = createDelivery();

  // What is known. The status follows from these, and `update` is the only place that sets it.
  let accepted:
    | { readonly revision: number; readonly config: unknown; readonly expiresAtMs?: number }
    | undefined;
  let syncedAtMs: number | undefined;
  /** Whether a provider, and not only the cache, supplied what is in effect. */
  let synced = false;
  let problem: ConnectionProblem | undefined;
  let cacheProblem: ConnectionProblem | undefined;
  let status: ConnectionStatus = Object.freeze({ state: 'initializing' });

  // What the provider last returned from a load, which "unchanged" refers to.
  let loaded: { readonly config: unknown } | undefined;
  let loading: Promise<ConnectionStatus> | undefined;
  let unsubscribe: (() => void) | undefined;
  let closing: Promise<void> | undefined;
  let cancelLoad = () => {};
  /** When the next load is due. */
  let nextLoad = Number.POSITIVE_INFINITY;
  let cancelStale = () => {};
  let writes: Promise<void> = Promise.resolve();

  let failures = 0;
  /** Subscriptions lost in a row. A load that succeeds does not bring one back. */
  let drops = 0;
  /** Largest revision an update announced. */
  let announced = 0;
  /** Whether the last load gave an older revision than the engine has. */
  let outdated = false;
  /** Loads in a row that did not deliver the newest revision known. */
  let lags = 0;
  /** Whether an update was missed while a load was under way. */
  let again = false;

  const behind = () => outdated || announced > (accepted?.revision ?? 0);
  const update = () => {
    if (status.state === 'closed') return;
    cancelStale();
    const now = host.now();
    const times = [
      accepted?.expiresAtMs,
      staleAfterMs === undefined || syncedAtMs === undefined
        ? undefined
        : syncedAtMs + staleAfterMs,
    ].filter((time) => time !== undefined);
    const stale = !synced || times.some((time) => now >= time);
    const expired = accepted?.expiresAtMs !== undefined && now >= accepted.expiresAtMs;
    const next: ConnectionStatus = {
      state: cancellation.aborted
        ? 'closed'
        : !accepted
          ? 'initializing'
          : stale
            ? 'stale'
            : problem || behind()
              ? 'degraded'
              : 'ready',
      revision: accepted?.revision,
      syncedAtMs,
      problem:
        problem ??
        (expired
          ? { code: 'expired', issues: [] }
          : behind() && (accepted || outdated)
            ? behindProblem
            : cacheProblem),
    };
    if (accepted && !stale && !cancellation.aborted && times.length)
      cancelStale = host.schedule(update, Math.min(Math.min(...times) - now, longest));
    const same = (['state', 'revision', 'syncedAtMs'] as const).every(
      (field) => status[field] === next[field],
    );
    // A fresh `expired` problem says nothing new.
    const { problem: old } = status;
    if (same && (old === next.problem || (old?.code === 'expired' && expired && !problem))) return;
    status = Object.freeze(next);
    const current = status;
    deliver(
      [...listeners].map((listener) => () => {
        if (listeners.has(listener)) listener.call(current);
      }),
    );
  };
  const fail = (next: ConnectionProblem) => {
    failures++;
    problem = next;
    update();
  };
  /** The provider vouched for what is in effect. */
  const confirm = (news: boolean) => {
    failures = 0;
    problem = undefined;
    synced = true;
    outdated = false;
    // Hearing the same again while a newer revision exists does not make it current.
    if (!news && behind()) return update();
    const at = host.now();
    syncedAtMs = at;
    const { config } = accepted ?? {};
    if (cache)
      writes = writes
        .then(() => cache.write({ syncedAtMs: at, config }))
        .then(
          () => undefined,
          (error: unknown): ConnectionProblem => ({ code: 'cache', error, issues: [] }),
        )
        .then((failed) => {
          cacheProblem = failed;
          update();
        });
    update();
  };
  const announce = (revision: unknown) => {
    if (Number.isSafeInteger(revision)) announced = Math.max(announced, revision as number);
  };
  /** Offer a complete configuration to the engine. Returns why it had no effect, if so. */
  const offer = (config: unknown, cachedAtMs?: number): ConnectionProblem | 'older' | undefined => {
    const fields = (
      typeof config === 'object' && config !== null ? config : {}
    ) as Partial<FeatureConfig> & { tenantId?: unknown };
    // The engine would call it invalid. This connection knows that it is someone else's.
    if (fields.tenantId !== tenantId) return { code: 'scope-mismatch', issues: [] };
    const result = engine.apply(config, tenantId);
    // Feature listeners have run. They may have closed the connection or caused an update.
    if (cancellation.aborted) return undefined;
    const { expiresAtMs } = fields;
    if (!result.ok) {
      if (result.code !== 'stale-revision') {
        // The provider has this revision, even though this version cannot use it.
        if (result.code === 'invalid') announce(fields.revision);
        return problemOf(result);
      }
      // The same revision again confirms that nothing changed. An older one proves nothing:
      // it comes from a lagging replica, and must not make the connection look current.
      if (cachedAtMs !== undefined || fields.revision !== result.revision) return 'older';
      const revision = result.revision as number;
      const news = accepted?.revision !== revision;
      if (news) accepted = { revision, config, expiresAtMs };
      confirm(news);
      return undefined;
    }
    if (accepted && result.revision < accepted.revision) return undefined;
    accepted = { revision: result.revision, config, expiresAtMs };
    if (cachedAtMs === undefined) confirm(true);
    else {
      synced = false;
      syncedAtMs = cachedAtMs;
      update();
    }
    return undefined;
  };

  /** Schedule the next load. One that is due earlier stays, unless the plan starts afresh. */
  const plan = (afresh: boolean) => {
    // A load that is under way plans the next one itself.
    if (cancellation.aborted || loading) return;
    const attempts = Math.max(failures, lags, provider.subscribe && !unsubscribe ? drops : 0);
    const delay = attempts
      ? Math.min(maxRetryMs, retryMs * 2 ** Math.min(attempts - 1, 30)) * (0.5 + host.random() / 2)
      : pollMs === undefined
        ? Number.POSITIVE_INFINITY
        : pollMs * (0.9 + host.random() / 5);
    const at = host.now() + Math.min(delay, longest);
    if (!afresh && (nextLoad <= at || delay === Number.POSITIVE_INFINITY)) return;
    cancelLoad();
    nextLoad = Number.POSITIVE_INFINITY;
    if (delay === Number.POSITIVE_INFINITY) return;
    nextLoad = at;
    cancelLoad = host.schedule(() => void refresh(), at - host.now());
  };
  /** Load everything, because an update could not be used. */
  const reload = () => {
    if (loading) again = true;
    // After a failure, updates must not cause loads faster than retries would.
    else if (failures || lags) plan(false);
    else void refresh();
  };
  const receive = (received: unknown) => {
    if (!isPatch(received)) {
      const refused = offer(received);
      if (refused === undefined) return plan(true);
      if (refused !== 'older') fail(refused);
      return plan(false);
    }
    const patch = readPatch(received);
    const base = tenantId === undefined ? engine.config : undefined;
    const known = base?.revision ?? accepted?.revision ?? 0;
    if (!patch) {
      announce((received as { readonly revision?: unknown }).revision);
      return reload();
    }
    if (patch.revision <= known) {
      // Another connection of this engine applied it first.
      if (base && patch.revision === known && known > (accepted?.revision ?? 0)) offer(base);
      return;
    }
    announce(patch.revision);
    // A gap means an update was lost. Loading everything repairs it.
    if (!base || patch.baseRevision !== base.revision || offer(patched(base, patch))) reload();
  };
  const listen = () => {
    if (unsubscribe || !provider.subscribe) return;
    let ended = false;
    let stop: (() => void) | undefined;
    const release = () => {
      try {
        stop?.();
      } catch {
        // The subscription is over either way, for example because its socket has closed.
      }
    };
    const end = () => {
      ended = true;
      unsubscribe = undefined;
      release();
    };
    const lose = (error: unknown) => {
      if (ended) return;
      end();
      drops++;
      fail({ code: 'transport', error, issues: [] });
      plan(false);
    };
    unsubscribe = end;
    try {
      stop = provider.subscribe((received) => {
        if (ended) return;
        drops = 0;
        receive(received);
      }, lose);
      // It may have failed before it returned.
      if (ended) release();
    } catch (error) {
      lose(error);
    }
  };
  const load = async () => {
    if (cancellation.aborted) return;
    cancelLoad();
    nextLoad = Number.POSITIVE_INFINITY;
    // Subscribe first: an update published during the load would otherwise be missed.
    listen();
    if (cancellation.aborted) return;
    try {
      const received = await provider.load(cancellation);
      if (cancellation.aborted) return;
      if (received === undefined && !loaded)
        throw new Error('The provider answered "unchanged" to the first load');
      // "Unchanged" stands for the same document. The engine may have lost or replaced it.
      const config = received === undefined ? loaded?.config : received;
      const refused = offer(config);
      loaded = { config };
      outdated = refused === 'older';
      if (refused === 'older') update();
      else if (refused) fail(refused);
    } catch (error) {
      if (!cancellation.aborted) fail({ code: 'transport', error, issues: [] });
    }
  };
  const refresh = (): Promise<ConnectionStatus> => {
    // In a later microtask, so that `loading` is set before a provider can call back.
    loading ??= Promise.resolve()
      .then(load)
      .then(() => {
        loading = undefined;
        lags = behind() ? lags + 1 : 0;
        // At once only the first time. If loads do not help, they must not follow each other.
        const now = again && !failures && lags < 2;
        again = false;
        if (now) void refresh();
        else plan(true);
        return status;
      });
    return loading;
  };
  const restore = async () => {
    try {
      const entry = (await cache?.read()) as Partial<CachedConfiguration> | undefined;
      const at = entry?.syncedAtMs;
      if (cancellation.aborted || typeof at !== 'number') return;
      // A clock that was set back must not make an old entry look new.
      const age = host.now() - at;
      if (age < 0 || (options.maxCacheAgeMs !== undefined && age > options.maxCacheAgeMs)) return;
      offer(entry?.config, at);
      // The load may have ended with an older revision, and nothing else would follow.
      if (!synced && !loading) {
        lags = Math.max(lags, 1);
        plan(false);
      }
    } catch (error) {
      cacheProblem = { code: 'cache', error, issues: [] };
      update();
    }
  };
  const restored = restore();
  const settled = refresh().then(() => (synced ? undefined : restored));

  return Object.freeze({
    get status() {
      return status;
    },
    settled,
    subscribe(call: (status: ConnectionStatus) => void) {
      const listener = { call };
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    refresh,
    close() {
      if (!closing) {
        cancellation.aborted = true;
        closing = Promise.resolve().then(() => provider.close?.());
        cancelLoad();
        unsubscribe?.();
        update();
      }
      return closing;
    },
  });
}

/** The part of a `fetch` response that {@link httpProvider} uses. */
export interface HttpResponse {
  /** Status code. */
  readonly status: number;
  /** Response headers. */
  readonly headers: {
    /**
     * Read one header.
     * @param name - Header name.
     * @returns Its value, or null.
     */
    get(name: string): string | null;
  };
  /** Read the body. */
  text(): Promise<string>;
}

/** Settings of {@link httpProvider}. */
export interface HttpProviderOptions {
  /** Address of the configuration document. */
  readonly url: string;
  /**
   * Sends a request. Pass the application's own function to add authentication or a timeout.
   * @param url - Address.
   * @param init - Request headers.
   * @returns The response.
   */
  fetch(
    url: string,
    init: { readonly headers: { readonly [name: string]: string } },
  ): Promise<HttpResponse>;
}

/**
 * Load configuration over HTTP. Sends the last entity tag, so an unchanged document is not
 * transferred again. Combine it with `pollMs`.
 * @param options - Address and transport.
 * @returns A provider for {@link connect}.
 */
export function httpProvider(options: HttpProviderOptions): ConfigurationProvider {
  const { url, fetch } = options;
  /** Entity tag of the last document each connection received. */
  const tags = new WeakMap<Cancellation, string>();
  return {
    async load(cancellation) {
      const tag = tags.get(cancellation);
      const response = await fetch(url, {
        headers: { accept: 'application/json', ...(tag ? { 'if-none-match': tag } : {}) },
      });
      if (response.status === 304 && tag) return undefined;
      if (response.status !== 200) throw new Error(`Configuration request: ${response.status}`);
      const parsed = parseJson(await response.text());
      if (!parsed.ok) throw new Error(`Configuration document: ${parsed.issues[0].code}`);
      tags.set(cancellation, response.headers.get('etag') ?? '');
      return parsed.value;
    },
  };
}
