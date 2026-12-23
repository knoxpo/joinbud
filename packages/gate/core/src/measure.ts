import { FeaturesError, type JsonValue } from './json.js';
import type { Exposure } from './orchestration.js';

/** Who saw or did something, by the ids that your features use. */
export interface Who {
  /** Signed-in user. */
  readonly subjectId?: string | undefined;
  /** Visitor or installation. */
  readonly anonymousId?: string | undefined;
  /** Tenant. */
  readonly tenantId?: string | undefined;
}

/** What {@link createMeasure} needs. */
export interface MeasureOptions {
  /** Address that takes the events of an environment, ending in `/events`. */
  readonly url: string;
  /**
   * Sends a request. Pass the application's own function to add the key.
   * @param url - Address.
   * @param init - Method, headers and body.
   * @returns The response, of which only the status is read.
   */
  fetch(
    url: string,
    init: {
      readonly method: 'POST';
      readonly headers: { readonly [name: string]: string };
      readonly body: string;
      /** Lets a browser finish the request after the page is left. */
      readonly keepalive: boolean;
    },
  ): Promise<{ readonly status: number }>;
  /** Whether it may record from the start. `false` until somebody consents. Defaults to `true`. */
  readonly enabled?: boolean;
  /** Longest wait before something is sent, in milliseconds. Defaults to 10 seconds. */
  readonly intervalMs?: number;
  /** Receives failures. Nothing here ever throws into the application. */
  readonly onError?: (error: unknown) => void;
}

/** Records for one person. */
export interface Measured {
  /**
   * Records that they saw a feature. Pass it to `trackExposure` as its callback.
   * @param exposure - What they saw.
   */
  exposed(exposure: Exposure): void;
  /**
   * Records something they did.
   * @param name - Event that a metric counts.
   * @param value - Amount, for metrics about sums and averages.
   */
  track(name: string, value?: number): void;
}

/** Collects exposures and events, and sends them together. */
export interface Measure {
  /**
   * Records for one person.
   * @param who - Their ids.
   * @returns Functions that record.
   */
  of(who: Who): Measured;
  /**
   * Switch recording on or off, for example when somebody gives or withdraws consent. Switching it
   * off forgets what was not sent yet.
   * @param enabled - Whether to record.
   */
  enable(enabled: boolean): void;
  /** Send what is waiting now, for example before a page or a process ends. */
  flush(): Promise<void>;
}

interface Timers {
  setTimeout(run: () => void, delayMs: number): unknown;
  clearTimeout(timer: unknown): void;
}
const timers = globalThis as unknown as Timers;

type Item = { readonly atMs: number } & { readonly [name: string]: JsonValue };
interface Batch {
  readonly id: string;
  readonly exposures: Item[];
  readonly events: Item[];
  tries: number;
}

/** What the server accepts in one request, and what waits at most. */
const most = 500;
const waiting = 20;
const day = 86_400_000;
/** Half of an id that no other request of a day has. Nothing depends on it being secret. */
const part = () => Math.random().toString(36).slice(2);

/**
 * Send what people see and do to a JoinBud Gate server, which compares the variants of its
 * experiments with it. Events are sent in groups. A group that fails is sent again with the same
 * id, so nothing counts twice.
 * @param options - Address, transport and consent.
 * @returns A recorder.
 */
export function createMeasure(options: MeasureOptions): Measure {
  const { url, intervalMs = 10_000 } = options;
  if (!(intervalMs > 0)) throw new FeaturesError('invalid-options', 'intervalMs must be positive');
  let enabled = options.enabled ?? true;
  let open: Batch | undefined;
  let queue: Batch[] = [];
  let timer: unknown;
  let sending: Promise<void> | undefined;

  const wait = (ms = intervalMs) => {
    if (timer !== undefined || !enabled) return;
    timer = timers.setTimeout(() => {
      timer = undefined;
      void flush();
    }, ms);
    // A process does not stay alive for this.
    (timer as { unref?: () => void }).unref?.();
  };
  const send = async (batch: Batch) => {
    const now = Date.now();
    // How long ago, because the clock of a device can be wrong.
    const since = (items: readonly Item[]) =>
      items.map(({ atMs, ...item }) => ({
        ...item,
        agoMs: Math.min(day, Math.max(0, now - atMs)),
      }));
    const body = JSON.stringify({
      batch: batch.id,
      exposures: since(batch.exposures),
      events: since(batch.events),
    });
    const { status } = await options.fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
      // Browsers refuse more than 64 KiB of these.
      keepalive: body.length < 20_000,
    });
    if (status >= 200 && status < 300) return;
    // The server will not think otherwise about the same request, except when it is busy.
    if (status >= 400 && status < 500 && status !== 408 && status !== 429) batch.tries = 5;
    throw new Error(`Events request: ${status}`);
  };
  const run = async () => {
    for (let batch = queue[0]; batch; batch = queue[0]) {
      try {
        await send(batch);
        queue = queue.filter((one) => one !== batch);
      } catch (error) {
        options.onError?.(error);
        if (++batch.tries >= 5) queue = queue.filter((one) => one !== batch);
        else return wait(intervalMs * 2 ** batch.tries);
      }
    }
  };
  function flush(): Promise<void> {
    if (open) queue = [...queue, open].slice(-waiting);
    open = undefined;
    sending ??= run().finally(() => {
      sending = undefined;
      if (queue.length || open) wait();
    });
    return sending;
  }
  const add = (kind: 'exposures' | 'events', item: { readonly [name: string]: JsonValue }) => {
    if (!enabled) return;
    open ??= { id: `${part()}${part()}`, exposures: [], events: [], tries: 0 };
    open[kind].push({ ...item, atMs: Date.now() });
    if (open.exposures.length + open.events.length >= most) void flush();
    else wait();
  };
  return Object.freeze({
    of(who: Who): Measured {
      const ids = Object.fromEntries(
        (['subjectId', 'anonymousId', 'tenantId'] as const).flatMap((name) => {
          const id = who[name];
          return id ? [[name, id] as const] : [];
        }),
      );
      return Object.freeze({
        exposed({ key, value, ruleId }: Exposure) {
          // Only a rule can be an experiment.
          if (ruleId !== undefined) add('exposures', { ...ids, feature: key, ruleId, value });
        },
        track(name: string, value?: number) {
          add('events', { ...ids, name, ...(value === undefined ? {} : { value }) });
        },
      });
    },
    enable(next: boolean) {
      enabled = next;
      if (next) return;
      open = undefined;
      queue = [];
      timers.clearTimeout(timer);
      timer = undefined;
    },
    flush,
  });
}
