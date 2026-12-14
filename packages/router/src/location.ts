import { parseRouteUrl, reject, serializeRouteUrl } from './url.js';

/** One history entry as observed by an application router. */
export interface LocationEntry {
  /** Root-relative document path, search and fragment. */
  readonly href: string;
  /** Position within a managed history lineage, or null on an entry belonging to another owner. */
  readonly index: number | null;
  /** Identifier shared by entries with comparable indexes, or null for a foreign entry. */
  readonly lineage: string | null;
  /** Distinct entry identity used to recognize the expected restoration after a rejected pop. */
  readonly key: string | null;
}

/** Access to session history without coupling route matching to a DOM or a navigation guard. */
export interface LocationAdapter {
  /** Read the current entry without modifying the history stack. */
  current(): LocationEntry;
  /** Append a canonical URL after successful navigation.
   * @param href - Root-relative target.
   */
  push(href: string): void;
  /** Replace the current entry and preserve its managed identity.
   * @param href - Root-relative target.
   */
  replace(href: string): void;
  /** Request a relative history traversal. Out-of-range traversal has no effect.
   * @param delta - Nonzero signed number of entries to traverse.
   */
  go(delta: number): void;
  /** Observe traversals. Push and replace are initiated by the router and do not emit pop events.
   * @param listener - Receives a fresh snapshot after a traversal.
   * @returns An idempotent function that releases this subscription.
   */
  onPop(listener: (entry: LocationEntry) => void): () => void;
}

function canonical(href: string) {
  return serializeRouteUrl(parseRouteUrl(href));
}
function step(delta: number) {
  if (!Number.isSafeInteger(delta) || !delta) reject('invalid-history-delta');
}

/** Create a location adapter for headless applications and deterministic history tests.
 * @param initial - Initial root-relative URL, defaulting to the root path.
 * @returns An independently owned memory history.
 */
export function createMemoryLocation(initial = '/'): LocationAdapter {
  const lineage = crypto.randomUUID();
  const entry = (href: string, index: number): LocationEntry =>
    Object.freeze({ href: canonical(href), index, lineage, key: crypto.randomUUID() });
  const entries = [entry(initial, 0)];
  const listeners = new Set<(value: LocationEntry) => void>();
  let current = 0;
  return {
    current: () => entries[current],
    push(href) {
      const next = entry(href, current + 1);
      entries.splice(current + 1, entries.length, next);
      current++;
    },
    replace(href) {
      entries[current] = Object.freeze({ ...entries[current], href: canonical(href) });
    },
    go(delta) {
      step(delta);
      const dest = current + delta;
      if (dest < 0 || dest >= entries.length) return;
      current = dest;
      const target = entries[current];
      for (const listener of [...listeners]) listener(target);
    },
    onPop(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** Host methods used by the optional browser adapter. Existing Window objects satisfy this shape. */
export interface BrowserLocationHost {
  /** Current browser URL. */
  readonly location: {
    /** Serialized pathname from the host. */
    readonly pathname: string;
    /** Serialized query with leading question mark when present. */
    readonly search: string;
    /** Browser-only fragment with leading hash when present. */
    readonly hash: string;
  };
  /** Browser's current session history interface. */
  readonly history: {
    /** Current structured history state, including any fields owned by other integrations. */
    readonly state: unknown;
    /** Add a new same-origin entry.
     * @param data - Structured entry metadata.
     * @param title - Legacy title argument.
     * @param url - Canonical root-relative URL.
     */
    pushState(data: unknown, title: string, url: string): void;
    /** Replace a same-origin entry.
     * @param data - Structured entry metadata.
     * @param title - Legacy title argument.
     * @param url - Canonical root-relative URL.
     */
    replaceState(data: unknown, title: string, url: string): void;
    /** Request asynchronous traversal.
     * @param delta - Signed offset from the current entry.
     */
    go(delta: number): void;
  };
  /** Listen for browser traversal events.
   * @param name - Event name.
   * @param listener - Callback reading the resulting location.
   */
  addEventListener(name: 'popstate', listener: () => void): void;
  /** Remove one browser traversal listener.
   * @param name - Event name.
   * @param listener - Previously registered callback.
   */
  removeEventListener(name: 'popstate', listener: () => void): void;
}

interface Stamp {
  root: string;
  index: number;
  lineage: string;
  key: string;
}
const stateKey = '__joinbudHistory';
function owned(state: unknown, root: string): Stamp | undefined {
  if (!state || typeof state !== 'object' || !Object.hasOwn(state, stateKey)) return;
  const mark = (state as Record<string, unknown>)[stateKey] as Partial<Stamp> | null;
  if (
    mark &&
    mark.root === root &&
    typeof mark.lineage === 'string' &&
    typeof mark.key === 'string' &&
    typeof mark.index === 'number' &&
    Number.isSafeInteger(mark.index) &&
    mark.index >= 0
  )
    return mark as Stamp;
}

/** Adapt an explicitly supplied browser window. Only an initial empty history state is adopted.
 * @param host - Window supplying location, history and popstate events.
 * @param rootId - Stable identifier of the router owning new history entries.
 * @returns A history adapter that identifies foreign entries by null coordinates.
 */
export function createBrowserLocation(host: BrowserLocationHost, rootId: string): LocationAdapter {
  if (!rootId) reject('invalid-root-id');
  const href = () => host.location.pathname + host.location.search + host.location.hash;
  const first = (): Stamp => ({
    root: rootId,
    lineage: crypto.randomUUID(),
    key: crypto.randomUUID(),
    index: 0,
  });
  if (host.history.state == null) host.history.replaceState({ [stateKey]: first() }, '', href());
  function current(): LocationEntry {
    const mark = owned(host.history.state, rootId);
    return {
      href: href(),
      index: mark?.index ?? null,
      lineage: mark?.lineage ?? null,
      key: mark?.key ?? null,
    };
  }
  return {
    current,
    push(url) {
      const prior = owned(host.history.state, rootId);
      const next = prior ? { ...prior, index: prior.index + 1, key: crypto.randomUUID() } : first();
      host.history.pushState({ [stateKey]: next }, '', canonical(url));
    },
    replace(url) {
      const state = host.history.state;
      // Only mutate metadata we own. A foreign entry stays detectably foreign after a URL replace.
      host.history.replaceState(state, '', canonical(url));
    },
    go(delta) {
      step(delta);
      host.history.go(delta);
    },
    onPop(listener) {
      const notify = () => listener(current());
      host.addEventListener('popstate', notify);
      return () => host.removeEventListener('popstate', notify);
    },
  };
}
