import type { FeatureConfig } from './config.js';
import {
  accepts,
  checkShape,
  compile,
  type FeatureManifest,
  type FeatureMap,
  type FeatureValue,
  type FieldCheck,
  integer,
  type KeysOfKind,
  spread,
  text,
} from './definitions.js';
import { createDelivery } from './delivery.js';
import {
  type Decision,
  type EvaluationContext,
  evaluate,
  type Input,
  mayPrefer,
  type Outcome,
  preferable,
  type TraceStep,
} from './evaluator.js';
import {
  Check,
  copyJson,
  FeaturesError,
  isObject,
  type JsonObject,
  type JsonValue,
  jsonEqual,
} from './json.js';
import type { ApplyResult, Project, State } from './project.js';

/** Outcome of storing a preference in a scope. */
export type PreferenceResult =
  | {
      /** The preference is stored. An opt-out is stored even while something else decides. */
      readonly ok: true;
    }
  | {
      /** The previous preference stays in effect. */
      readonly ok: false;
      /** Why the preference was refused. */
      readonly code:
        | 'unknown-feature'
        | 'not-permitted'
        | 'invalid-value'
        | 'unavailable'
        | 'overruled';
    };

/** Diagnostic explanation of one decision. Treat it as sensitive. */
export interface Explanation {
  /** The decision explained. */
  readonly decision: Decision;
  /** Manifest the decision was made with. */
  readonly manifestId: string;
  /** Evaluation time in Unix milliseconds. */
  readonly nowMs: number;
  /** Names of the context fields that were present. Values are never included. */
  readonly contextFields: readonly string[];
  /** Evaluation steps in order, up to the one that decided. */
  readonly steps: readonly TraceStep[];
}

/** Settings of one evaluation scope. */
export interface ScopeOptions {
  /** Stored user preferences by feature key. Ineligible ones are kept but ignored. */
  readonly preferences?: { readonly [key: string]: JsonValue };
  /** Stored experiment assignments by rollout key, which outlive weight changes. */
  readonly assignments?: { readonly [rolloutKey: string]: JsonValue };
  /** Keep the configuration in effect now for the scope's whole life, as a request should. */
  readonly pinned?: boolean;
}

/**
 * Reads and observes decisions. Scopes and hydrated features have these methods, so framework
 * adapters and feature modules accept either.
 * @typeParam D - Feature definitions.
 */
export interface FeatureReader<D extends FeatureMap = FeatureMap> {
  /** Definitions of the features. */
  readonly manifest: FeatureManifest<D>;
  /**
   * Whether a Boolean feature is available and true.
   * @typeParam K - Feature key.
   * @param key - Boolean feature key.
   * @returns True only when the feature may be used.
   */
  isEnabled<K extends KeysOfKind<D, 'boolean'>>(key: K): boolean;
  /**
   * Selected variant, or the safe one while unavailable. Check availability before activating it.
   * @typeParam K - Feature key.
   * @param key - Variant feature key.
   * @returns The variant name.
   */
  variant<K extends KeysOfKind<D, 'variant'>>(key: K): FeatureValue<D[K]>;
  /**
   * Current value of any feature, or its safe default while unavailable.
   * @typeParam K - Feature key.
   * @param key - Feature key.
   * @returns An immutable value.
   */
  value<K extends keyof D & string>(key: K): FeatureValue<D[K]>;
  /**
   * Decide one feature.
   * @typeParam K - Feature key.
   * @param key - Feature key.
   * @returns A frozen decision at the revision in effect.
   */
  evaluate<K extends keyof D & string>(key: K): Decision<FeatureValue<D[K]>>;
  /**
   * Decision whose identity changes only when value or availability changes. Its revision may
   * therefore lag. Keeps working after disposal, so a final render does not fail.
   * @typeParam K - Feature key.
   * @param key - Feature key.
   * @returns A stable frozen decision.
   */
  getSnapshot<K extends keyof D & string>(key: K): Decision<FeatureValue<D[K]>>;
  /**
   * Observe changes of value or availability. Not called initially.
   * @typeParam K - Feature key.
   * @param key - Feature key.
   * @param listener - Receives the new decision after the whole change is in effect.
   * @returns Stops observing. Safe to call twice.
   */
  subscribe<K extends keyof D & string>(
    key: K,
    listener: (decision: Decision<FeatureValue<D[K]>>) => void,
  ): () => void;
}

/**
 * Evaluates features for one context.
 * @typeParam D - Feature definitions.
 */
export interface FeatureScope<D extends FeatureMap = FeatureMap> extends FeatureReader<D> {
  /** Context in effect. */
  readonly context: EvaluationContext;
  /** Preferences in effect, including ignored ones. */
  readonly preferences: { readonly [key: string]: JsonValue };
  /** How often {@link FeatureScope.replacePreferences} was called. */
  readonly replacements: number;
  /**
   * Decide several features at one revision and time.
   * @typeParam K - Feature keys.
   * @param keys - Feature keys.
   * @returns Decisions by key.
   */
  evaluateMany<const K extends keyof D & string>(
    keys: readonly K[],
  ): { readonly [P in K]: Decision<FeatureValue<D[P]>> };
  /**
   * Decide a feature whose key is only known at run time.
   * @param key - Any text.
   * @returns A decision; `error` with a null value when the feature is not defined.
   */
  lookup(key: string): Decision;
  /**
   * Explain a decision step by step. Slower than evaluating, and reveals policy structure.
   * @typeParam K - Feature key.
   * @param key - Feature key.
   * @returns A trace without context values.
   */
  explain<K extends keyof D & string>(key: K): Explanation;
  /**
   * Replace the context.
   * @param context - New context, for the same environment.
   */
  updateContext(context: EvaluationContext): void;
  /**
   * Move evaluation time, for example when a schedule boundary passes.
   * @param nowMs - New time in Unix milliseconds.
   */
  refreshTime(nowMs: number): void;
  /**
   * Set or clear a preference in this scope. Persisting it is the host's task.
   * @param key - Feature key.
   * @param value - Chosen value, or undefined to clear the choice.
   * @returns Whether the choice took effect, and why not.
   */
  setPreference(key: string, value: JsonValue | undefined): PreferenceResult;
  /**
   * Replace all preferences, for example when stored ones arrive. Like those given to
   * `scope()`, they are not tested: ineligible ones are kept but ignored.
   * @param preferences - Stored user preferences by feature key.
   */
  replacePreferences(preferences: { readonly [key: string]: JsonValue }): void;
  /** Drop subscriptions. Later evaluation throws; {@link FeatureScope.getSnapshot} still works. */
  dispose(): void;
}

/**
 * Settings of {@link createFeatures}.
 * @typeParam D - Feature definitions.
 */
export interface FeaturesOptions<D extends FeatureMap = FeatureMap> {
  /** Definitions from {@link defineFeatures}, or an equivalent validated manifest. */
  readonly definitions: FeatureManifest<D>;
  /** Result of {@link configured}. Set it to evaluate against configuration. */
  readonly project?: Project;
  /** Environment of every scope. Required with `project` and with `overrides`. */
  readonly environment?: string;
  /** Configuration in effect from the start. Creation fails if it is invalid. */
  readonly config?: unknown;
  /** Values fixed by the build. They outrank every assignment, but not a denial. */
  readonly static?: { readonly [K in keyof D]?: FeatureValue<D[K]> };
  /** Values forced during development. Refused outside development, local and test. */
  readonly overrides?: { readonly [K in keyof D]?: FeatureValue<D[K]> };
  /** Receives listener failures. By default they surface as unhandled rejections. */
  readonly onError?: (error: unknown) => void;
}

/**
 * Feature engine: definitions plus the configuration in effect.
 * @typeParam D - Feature definitions.
 */
export interface Features<D extends FeatureMap = FeatureMap> {
  /** Definitions the engine evaluates. */
  readonly manifest: FeatureManifest<D>;
  /** Project configuration in effect, if any. */
  readonly config: FeatureConfig | undefined;
  /**
   * Create an evaluation scope for one user, request or test.
   * @param context - Trusted context.
   * @param options - Stored preferences and pinning.
   * @returns A scope the caller disposes.
   */
  scope(context: EvaluationContext, options?: ScopeOptions): FeatureScope<D>;
  /**
   * Validate project or tenant configuration and put it into effect atomically. The caller
   * states whose configuration it is, because the document itself is not trusted to.
   * @param config - Untrusted configuration.
   * @param tenantId - Tenant the document must belong to. Without it, only project
   * configuration is accepted.
   * @returns What changed, or why the previous configuration was kept.
   */
  apply(config: unknown, tenantId?: string): ApplyResult;
  /**
   * Forget a tenant's configuration, for example to bound memory on a server. This also lifts
   * its denials, except for features that wait for configuration (`bootstrap`). Only the last
   * revision number is kept, so that an older document stays refused.
   * @param tenantId - Tenant to forget.
   */
  removeTenant(tenantId: string): void;
  /** Dispose every subscribed scope and refuse further use. */
  dispose(): void;
}

interface Entry {
  decision: Decision;
  outcome: Outcome;
  snapshot: Decision;
  stamp: number;
  tenantStamp: number;
  version: number;
}
interface Listener {
  readonly call: (decision: Decision) => void;
}
/** A subscribed scope, as the engine sees it. */
interface Observer {
  collect(affected?: ReadonlySet<number>): (() => void)[];
  dispose(): void;
}

const same = (a: Decision, b: Decision) =>
  a.available === b.available && jsonEqual(a.value, b.value);

const overridable = new Set(['development', 'local', 'test']);

const string: FieldCheck = (value, path, check) => {
  if (typeof value !== 'string') check.report(path, 'type');
};

function checkContext(input: EvaluationContext, environment?: string): EvaluationContext {
  const check = new Check();
  const data = copyJson(input, '', check);
  checkShape(
    data,
    '',
    {
      subjectId: string,
      anonymousId: string,
      tenantId: string,
      channel: string,
      'environment!': (value, path) => {
        text(value, path, check);
        if (environment !== undefined && value !== environment) check.report(path, 'invalid-value');
      },
      'nowMs!': integer(0),
      capabilities: (value, path) => {
        if (!Array.isArray(value)) return check.report(path, 'type');
        for (const item of value) string(item, path, check);
      },
      attributes: (value, path) => {
        if (!isObject(value)) check.report(path, 'type');
      },
    },
    check,
  );
  check.raise('invalid-context', 'Invalid evaluation context');
  return data as unknown as EvaluationContext;
}

function plain(input: unknown, what: string): JsonObject {
  const check = new Check();
  const data = copyJson(input ?? {}, '', check);
  if (!isObject(data)) check.report('', 'type');
  check.raise('invalid-options', `Invalid ${what}`);
  return data as JsonObject;
}

/**
 * Create a feature engine. Evaluation is synchronous and performs no I/O.
 * @typeParam D - Feature definitions.
 * @param options - Definitions, configuration scope and host settings.
 * @returns An engine independent of every other one.
 * @throws {@link FeaturesError} for invalid definitions, options or initial configuration.
 */
export function createFeatures<D extends FeatureMap>(options: FeaturesOptions<D>): Features<D> {
  const graph = compile(options.definitions);
  const { project, environment } = options;
  if (project && environment === undefined)
    throw new FeaturesError('invalid-options', 'A project needs an environment');
  const values = (input: unknown, what: string) => {
    const data = plain(input, what);
    for (const key of Object.keys(data)) {
      const definition = graph.definitions[graph.index.get(key) ?? -1];
      if (!definition || !accepts(definition, data[key]))
        throw new FeaturesError('invalid-options', `Invalid ${what} for ${key}`);
    }
    return data;
  };
  const statics = values(options.static, 'static value');
  const overrides = values(options.overrides, 'override');
  if (Object.keys(overrides).length && !overridable.has(environment ?? ''))
    throw new FeaturesError(
      'overrides-forbidden',
      'Overrides need a development, local or test environment',
    );
  const manifest = graph.manifest as FeatureManifest<D>;
  let state: State = {
    tenants: new Map(),
    floors: new Map(),
    stamps: graph.keys.map(() => 0),
    stamp: 0,
  };
  let disposed = false;
  const observers = new Set<Observer>();
  const alive = () => {
    if (disposed) throw new FeaturesError('disposed', 'The feature engine is disposed');
  };

  // Deliveries wait until every affected decision is known, and a change made by a listener
  // is delivered after the current round, so listeners always see changes in commit order.
  const deliver = createDelivery(options.onError);
  const commit = (next: State, affected?: ReadonlySet<number>) => {
    state = next;
    deliver([...observers].flatMap((observer) => observer.collect(affected)));
  };

  const apply = (input: unknown, tenantId?: string): ApplyResult => {
    alive();
    const change = project?.admit(graph, environment as string, () => state, input, tenantId);
    if (!change) return { ok: false, code: 'scope-mismatch', issues: [] };
    if (change.state) commit(change.state, change.affected);
    return change.result;
  };

  const createScope = (input: EvaluationContext, settings: ScopeOptions = {}): FeatureScope<D> => {
    alive();
    let context = checkContext(input, environment);
    let preferences = plain(settings.preferences, 'preferences');
    let replacements = 0;
    const assignments = plain(settings.assignments, 'assignments');
    const pinned = settings.pinned ? state : undefined;
    const entries: (Entry | undefined)[] = [];
    const listeners = new Map<number, Set<Listener>>();
    const delivered = new Map<number, Decision>();
    // Bumped when context or time changes, which may affect every feature.
    let version = 0;
    let closed = false;

    const indexOf = (key: string): number => {
      const i = graph.index.get(key);
      if (i === undefined)
        throw new FeaturesError('unknown-feature', `Feature "${key}" is not defined`);
      return i;
    };
    const inputs = (now: State): Input => ({
      context,
      project: project?.policies,
      config: now.config,
      tenant: context.tenantId ? now.tenants.get(context.tenantId)?.config : undefined,
      preferences,
      assignments,
      statics,
      overrides,
    });
    const decisionOf = (i: number, outcome: Outcome, given: Input): Decision => {
      const { value, status, reason, source, ruleId } = outcome;
      const decision: { -readonly [K in keyof Decision]: Decision[K] } = {
        key: graph.keys[i],
        value,
        status,
        available: status === 'resolved' || status === 'fallback',
        reason,
        source,
        revision: given.config?.revision ?? 0,
      };
      if (given.tenant) decision.tenantRevision = given.tenant.revision;
      if (ruleId !== undefined) decision.ruleId = ruleId;
      if (graph.definitions[i].kind === 'variant') decision.variant = value as string;
      return Object.freeze(decision);
    };
    const fresh = (i: number, stamps: readonly number[], tenantStamps?: readonly number[]) => {
      const known = entries[i];
      return known &&
        known.version === version &&
        known.stamp === stamps[i] &&
        known.tenantStamp === (tenantStamps?.[i] ?? 0)
        ? known
        : undefined;
    };
    const entry = (i: number): Entry => {
      const now = pinned ?? state;
      const stamps = context.tenantId ? now.tenants.get(context.tenantId)?.stamps : undefined;
      const cached = fresh(i, now.stamps, stamps);
      if (cached) return cached;
      const given = inputs(now);
      const store = (at: number, outcome: Outcome) => {
        const previous = entries[at];
        const decision = decisionOf(at, outcome, given);
        entries[at] = {
          decision,
          outcome,
          snapshot: previous && same(previous.snapshot, decision) ? previous.snapshot : decision,
          version,
          stamp: now.stamps[at],
          tenantStamp: stamps?.[at] ?? 0,
        };
      };
      const decide = (at: number): Outcome => {
        const known = fresh(at, now.stamps, stamps);
        if (known) return known.outcome;
        evaluate(graph, given, at, decide, store);
        return (entries[at] as Entry).outcome;
      };
      decide(i);
      return entries[i] as Entry;
    };
    const tenantRevisionOf = (now: State) =>
      context.tenantId ? now.tenants.get(context.tenantId)?.config.revision : undefined;
    const current = (i: number): Decision => {
      const found = entry(i);
      const now = pinned ?? state;
      const revision = now.config?.revision ?? 0;
      const tenantRevision = tenantRevisionOf(now);
      // An unrelated publication changes the revision without re-evaluating the feature.
      if (found.decision.revision !== revision || found.decision.tenantRevision !== tenantRevision)
        found.decision = decisionOf(i, found.outcome, inputs(now));
      return found.decision;
    };
    const open = () => {
      if (closed || disposed) throw new FeaturesError('disposed', 'The feature scope is disposed');
    };

    const observer: Observer = {
      collect(affected) {
        const jobs: (() => void)[] = [];
        for (const i of [...listeners.keys()].sort((a, b) => a - b)) {
          if (affected && !affected.has(i)) continue;
          const next = entry(i).snapshot;
          if (same(delivered.get(i) as Decision, next)) continue;
          delivered.set(i, next);
          const active = listeners.get(i) as Set<Listener>;
          for (const listener of [...active])
            jobs.push(() => {
              if (active.has(listener)) listener.call(next);
            });
        }
        return jobs;
      },
      dispose: () => scope.dispose(),
    };
    const refresh = (affected?: ReadonlySet<number>) => {
      if (listeners.size) deliver(observer.collect(affected));
    };
    const kind = (i: number, expected: string) => {
      if (graph.definitions[i].kind !== expected)
        throw new FeaturesError('wrong-kind', `Feature "${graph.keys[i]}" is not ${expected}`);
      return i;
    };
    // The public types follow from the definitions, which the evaluator handles as plain JSON.
    // biome-ignore lint/suspicious/noExplicitAny: one cast instead of one per method.
    type Loose = any;

    const scope: FeatureScope<D> = {
      manifest,
      get context() {
        return context;
      },
      get preferences() {
        return preferences;
      },
      get replacements() {
        return replacements;
      },
      isEnabled(key) {
        open();
        const { decision } = entry(kind(indexOf(key), 'boolean'));
        return decision.available && decision.value === true;
      },
      variant(key) {
        open();
        return entry(kind(indexOf(key), 'variant')).decision.value as Loose;
      },
      value(key) {
        open();
        return entry(indexOf(key)).decision.value as Loose;
      },
      evaluate(key) {
        open();
        return current(indexOf(key)) as Loose;
      },
      evaluateMany(keys) {
        open();
        return Object.freeze(
          Object.fromEntries(keys.map((key) => [key, current(indexOf(key))])),
        ) as Loose;
      },
      lookup(key) {
        open();
        const i = graph.index.get(key);
        if (i !== undefined) return current(i);
        const now = pinned ?? state;
        const tenantRevision = tenantRevisionOf(now);
        return Object.freeze({
          key,
          value: null,
          status: 'error',
          available: false,
          reason: 'unknown-feature',
          source: 'definition',
          revision: now.config?.revision ?? 0,
          ...(tenantRevision === undefined ? {} : { tenantRevision }),
        } as const);
      },
      explain(key) {
        open();
        const i = indexOf(key);
        const steps: TraceStep[] = [];
        const decision = current(i);
        const ignore = () => {};
        evaluate(graph, inputs(pinned ?? state), i, (at) => entry(at).outcome, ignore, steps);
        return Object.freeze({
          decision,
          manifestId: graph.manifest.id,
          nowMs: context.nowMs,
          contextFields: Object.freeze([
            ...Object.keys(context).filter((name) => name !== 'attributes'),
            ...Object.keys(context.attributes ?? {}).map((name) => `attributes.${name}`),
          ]),
          steps: Object.freeze(steps.map((step) => Object.freeze(step))),
        });
      },
      getSnapshot(key) {
        return entry(indexOf(key)).snapshot as Loose;
      },
      subscribe(key, call) {
        open();
        alive();
        const i = indexOf(key);
        let active = listeners.get(i);
        if (!active) {
          active = new Set();
          listeners.set(i, active);
          delivered.set(i, entry(i).snapshot);
        }
        observers.add(observer);
        const listener: Listener = { call: call as Loose };
        const joined = active;
        joined.add(listener);
        return () => {
          if (!joined.delete(listener) || joined.size || listeners.get(i) !== joined) return;
          listeners.delete(i);
          delivered.delete(i);
          if (!listeners.size) observers.delete(observer);
        };
      },
      updateContext(next) {
        open();
        context = checkContext(next, environment);
        version++;
        refresh();
      },
      refreshTime(nowMs) {
        scope.updateContext({ ...context, nowMs });
      },
      replacePreferences(next) {
        open();
        preferences = plain(next, 'preferences');
        replacements++;
        version++;
        refresh();
      },
      setPreference(key, value) {
        open();
        const i = graph.index.get(key);
        if (i === undefined) return { ok: false, code: 'unknown-feature' };
        const definition = graph.definitions[i];
        const { [key]: _old, ...rest } = preferences;
        const affected = spread(graph, [i]);
        const put = (next: JsonObject) => {
          preferences = Object.freeze(next);
          for (const at of affected) {
            const known = entries[at];
            if (known) entries[at] = { ...known, version: -1 };
          }
        };
        if (value === undefined) {
          put(rest);
          refresh(affected);
          return { ok: true };
        }
        if (!preferable(definition, value)) return { ok: false, code: 'invalid-value' };
        if (!mayPrefer(definition, context)) return { ok: false, code: 'not-permitted' };
        const optOut = value === (definition.labs?.optOutVariant ?? false);
        const before = preferences;
        const kept = [...affected].map((at) => [at, entries[at]] as const);
        put({ ...rest, [key]: value });
        const { decision } = entry(i);
        // Opting out is always recorded. Opting in must work now, or the user is misled.
        if (!optOut && (!decision.available || decision.value !== value)) {
          // Restoring the entries keeps the identity of snapshots that callers already hold.
          preferences = before;
          for (const [at, known] of kept) entries[at] = known;
          return { ok: false, code: decision.available ? 'overruled' : 'unavailable' };
        }
        refresh(affected);
        return { ok: true };
      },
      dispose() {
        closed = true;
        // Deliveries already queued look in these sets.
        for (const active of listeners.values()) active.clear();
        listeners.clear();
        delivered.clear();
        observers.delete(observer);
      },
    };
    return Object.freeze(scope);
  };

  if (options.config !== undefined) {
    const result = apply(options.config);
    if (!result.ok)
      throw new FeaturesError(
        'invalid-config',
        `Initial configuration refused (${result.code})`,
        result.issues,
      );
  }
  return Object.freeze({
    manifest,
    get config() {
      return state.config;
    },
    scope: createScope,
    apply,
    removeTenant(tenantId: string) {
      alive();
      const next = project?.forget(state, tenantId);
      if (next) commit(next);
    },
    dispose() {
      disposed = true;
      for (const observer of [...observers]) observer.dispose();
    },
  });
}
