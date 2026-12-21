// Opt-in inspection. Nothing here is imported by the other entries, so an application that
// does not import `@joinbud/delta/devtools` ships none of it, and the kernel records nothing
// on its behalf: every answer is read from the graph at the moment it is asked.
import { describe, graphNode, type Inspection, nodeHandle, type ReadonlySignal } from './graph.js';

export type { Inspection } from './graph.js';

/**
 * A signal's place in the graph right now: kind, change count, subscribers, dependencies and
 * whether it is observed, stale or failed. Does not evaluate or subscribe.
 * @param target - Any Delta signal.
 */
export function inspect(target: ReadonlySignal<unknown>): Inspection {
  return describe(target);
}

/** One recorded change of a traced signal. Values are kept only if `values` was requested. */
export interface TraceEntry {
  /** The label given to `trace`. */
  readonly label: string;
  /** The signal's change count after this change. */
  readonly version: number;
  /** The new value, when `values` was requested. */
  readonly value?: unknown;
}

/**
 * Record a signal's changes into a bounded log. Subscribes, so it keeps the signal observed
 * until stopped.
 * @param target - Signal to follow.
 * @param label - Name used in the log.
 * @param options - `limit`: entries kept, oldest dropped first (default 100). `values`: also
 *   keep each value; off by default so sensitive data is not retained by accident.
 * @returns `entries` (live array) and `stop`.
 */
export function trace(
  target: ReadonlySignal<unknown>,
  label: string,
  options: { limit?: number; values?: boolean } = {},
): {
  /** Recorded changes, oldest first. */
  readonly entries: readonly TraceEntry[];
  /** Unsubscribe and stop recording. */
  stop(): void;
} {
  const limit = options.limit ?? 100;
  const entries: TraceEntry[] = [];
  const stop = target.subscribe((value) => {
    entries.push(
      options.values
        ? { label, version: describe(target).version, value }
        : { label, version: describe(target).version },
    );
    if (entries.length > limit) entries.shift();
  });
  return { entries, stop };
}

const labels = new WeakMap<object, string>();

/**
 * Give a signal a name for `graph` and `whyUpdated`. Without one, a computed is named after
 * its function and a source is `signal#<n>`.
 * @typeParam S - Signal type.
 * @param target - Signal to name.
 * @param name - Name shown in `graph` and `whyUpdated`.
 * @returns The same signal.
 */
export function label<S extends ReadonlySignal<unknown>>(target: S, name: string): S {
  labels.set(nodeHandle(target), name);
  return target;
}

const ids = new WeakMap<object, number>();
let nextId = 0;
function nameOf(node: object): string {
  const given = labels.get(node);
  if (given) return given;
  let id = ids.get(node);
  if (id === undefined) {
    id = ++nextId;
    ids.set(node, id);
  }
  const { kind, name } = graphNode(node);
  return name ? `${name}#${id}` : `${kind}#${id}`;
}

/** One node in a `graph` result. Edges refer to other entries by `id`. */
export interface GraphEntry {
  /** Label, function name or generated name, unique within the result. */
  readonly id: string;
  /** What sort of node it is. */
  readonly kind: 'signal' | 'computed' | 'listener' | 'effect';
  /** Times the value changed; 0 for listeners and effects. */
  readonly version: number;
  /** Ids of what it reads, in read order. */
  readonly dependencies: readonly string[];
  /** Ids of what reads it. */
  readonly subscribers: readonly string[];
}

/**
 * Every node connected to `roots`, upstream and downstream, as plain data. Reads edges only;
 * evaluates nothing and subscribes to nothing. The kernel keeps no registry of all nodes
 * (it would cost on every signal created), so a graph is always found from where you start.
 * @param roots - Signals to start from.
 * @param limit - Stop after this many nodes (default 10,000).
 */
export function graph(roots: readonly ReadonlySignal<unknown>[], limit = 10_000): GraphEntry[] {
  const seen = new Set<object>();
  const queue = roots.map(nodeHandle);
  const out: GraphEntry[] = [];
  while (queue.length && out.length < limit) {
    const node = queue.shift() as object;
    if (seen.has(node)) continue;
    seen.add(node);
    const { kind, version, dependencies, subscribers } = graphNode(node);
    out.push({
      id: nameOf(node),
      kind,
      version,
      dependencies: dependencies.map(nameOf),
      subscribers: subscribers.map(nameOf),
    });
    for (const next of [...dependencies, ...subscribers]) if (!seen.has(next)) queue.push(next);
  }
  return out;
}

/** Why a watched signal changed: the nodes upstream of it whose value changed since last time. */
export interface UpdateReason {
  /** The watched signal's change count. */
  readonly version: number;
  /** Changed upstream nodes, sources first, then the computeds between them and the target. */
  readonly changed: readonly string[];
}

/**
 * Explain each change of a signal: after every change, report which upstream signals and
 * computeds changed since the previous one. Subscribes while active. Costs a walk of the
 * upstream graph per change, so it is for development.
 * @param target - Signal to watch.
 * @param report - Receives the reason after each change.
 * @returns `stop`.
 */
export function whyUpdated(
  target: ReadonlySignal<unknown>,
  report: (reason: UpdateReason) => void,
): () => void {
  const root = nodeHandle(target);
  const versions = (): Map<object, number> => {
    const found = new Map<object, number>();
    const stack = [...graphNode(root).dependencies];
    while (stack.length) {
      const node = stack.pop() as object;
      if (found.has(node)) continue;
      const { version, dependencies } = graphNode(node);
      found.set(node, version);
      stack.push(...dependencies);
    }
    return found;
  };
  let before = new Map<object, number>();
  const stop = target.subscribe(() => {
    const after = versions();
    const changed: { node: object; source: boolean }[] = [];
    for (const [node, version] of after)
      if (before.get(node) !== version)
        changed.push({ node, source: graphNode(node).kind === 'signal' });
    before = after;
    changed.sort((a, b) => Number(b.source) - Number(a.source));
    report({
      version: graphNode(root).version,
      changed: changed.map((entry) => nameOf(entry.node)),
    });
  });
  before = versions();
  return stop;
}
