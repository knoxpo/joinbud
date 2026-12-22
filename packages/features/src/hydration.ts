import type { FeatureManifest, FeatureMap } from './definitions.js';
import { accepts, checkShape, compile, integer, oneOf, recordOf, text } from './definitions.js';
import { createDelivery } from './delivery.js';
import type { FeatureReader } from './engine.js';
import type { Decision } from './evaluator.js';
import { Check, copyJson, FeaturesError, type JsonValue, jsonEqual, own } from './json.js';

/** Decisions a server made for one client. Safe to show to that client, and to nobody else. */
export interface Projection {
  /** Discriminator. */
  readonly format: 'joinbud-features-projection';
  /** Format version. */
  readonly schemaVersion: 1;
  /** Manifest the decisions belong to. */
  readonly manifestId: string;
  /** Environment the decisions belong to. */
  readonly environment: string;
  /** Tenant the decisions belong to. The client needs it to refuse those of another one. */
  readonly tenantId?: string;
  /** Project configuration revision. */
  readonly revision: number;
  /** Tenant configuration revision, when there is one. */
  readonly tenantRevision?: number;
  /** Evaluation time in Unix milliseconds. */
  readonly nowMs: number;
  /** Opaque name of the session or page the projection was made for. Not a secret. */
  readonly audience?: string;
  /** Public decisions by feature key. */
  readonly decisions: { readonly [key: string]: ProjectedDecision };
}

/** The part of a decision that a client may see. */
export interface ProjectedDecision {
  /** Value in effect. */
  readonly value: JsonValue;
  /** Whether it may be used. */
  readonly status: 'resolved' | 'fallback' | 'unavailable';
}

/** What a projection must have been made for. */
export interface HydrationOptions {
  /** Environment of this client. */
  readonly environment: string;
  /** Tenant of this client. After a switch to another tenant, hydrate again. */
  readonly tenantId?: string;
  /** Audience the server was given. Required when the projection names one. */
  readonly audience?: string;
  /** Receives listener failures. By default they surface as unhandled rejections. */
  readonly onError?: (error: unknown) => void;
}

/**
 * Features as a server decided them.
 * @typeParam D - Feature definitions.
 */
export interface HydratedFeatures<D extends FeatureMap = FeatureMap> extends FeatureReader<D> {
  /**
   * Put a newer projection into effect, for example after navigation.
   * @param projection - Untrusted projection.
   * @returns False when it is older than the one in effect, which then stays. Older means a
   * smaller revision of the project or the tenant or, with equal ones, an earlier time.
   * @throws {@link FeaturesError} when it is invalid or made for something else.
   */
  update(projection: unknown): boolean;
  /**
   * After the first render, let a local scope decide `client-resolved` features from now on.
   * Features the server resolves keep following projections.
   * @param scope - Scope over public configuration.
   * @returns Stops following the scope and keeps its last decisions.
   * @throws {@link FeaturesError} when the scope is disposed. Nothing changes then.
   */
  follow(scope: FeatureReader<D>): () => void;
  /** Drop subscriptions. */
  dispose(): void;
}

const version = (value: JsonValue, path: string, check: Check) => {
  if (value !== 1) check.report(path, 'unsupported-version');
};

function readProjection(
  manifest: FeatureManifest,
  input: unknown,
  { environment, tenantId, audience }: HydrationOptions,
): Projection {
  const graph = compile(manifest);
  const check = new Check();
  const data = copyJson(input, '', check);
  const equal = (expected: string | undefined) => (value: JsonValue, path: string) => {
    if (value !== expected) check.report(path, 'invalid-value');
  };
  const complete = checkShape(
    data,
    '',
    {
      'format!': equal('joinbud-features-projection'),
      'schemaVersion!': version,
      'manifestId!': equal(manifest.id),
      'environment!': equal(environment),
      tenantId: text,
      'revision!': integer(0),
      tenantRevision: integer(1),
      'nowMs!': integer(0),
      audience: text,
      'decisions!': recordOf((value, path) => {
        checkShape(
          value,
          path,
          { 'value!': () => {}, 'status!': oneOf('resolved', 'fallback', 'unavailable') },
          check,
        );
      }),
    },
    check,
  );
  const projection = data as unknown as Projection;
  if (complete && !check.count) {
    if (projection.tenantId !== (tenantId || undefined)) check.report('tenantId', 'invalid-value');
    if (projection.audience !== (audience || undefined)) check.report('audience', 'invalid-value');
    for (const [key, { value }] of Object.entries(projection.decisions)) {
      const definition = graph.definitions[graph.index.get(key) ?? -1];
      if (!definition) check.report(`decisions.${key}`, 'unknown-feature');
      else if (!accepts(definition, value)) check.report(`decisions.${key}.value`, 'invalid-value');
    }
  }
  check.raise('invalid-projection', 'Invalid feature projection');
  return projection;
}

/**
 * Read features from a server's projection, so that the first client render makes the same
 * decisions as the server. The result has the reading methods of a scope, so framework
 * adapters accept it. It is a hint for the interface: the server must still authorize.
 *
 * A feature the projection does not contain is unavailable. The client cannot decide it.
 * @typeParam D - Feature definitions.
 * @param manifest - Definitions of this client.
 * @param input - Untrusted projection.
 * @param options - What the projection must have been made for.
 * @returns A reader the caller disposes.
 * @throws {@link FeaturesError} when the projection is invalid or made for something else.
 */
export function hydrateFeatures<D extends FeatureMap>(
  manifest: FeatureManifest<D>,
  input: unknown,
  options: HydrationOptions,
): HydratedFeatures<D> {
  const graph = compile(manifest);
  let projection = readProjection(manifest, input, options);
  const deliver = createDelivery(options.onError);
  const listeners = new Map<string, Set<{ readonly call: (decision: Decision) => void }>>();
  const snapshots = new Map<string, Decision>();
  /** What the listeners of a feature last heard. */
  const delivered = new Map<string, Decision>();
  /** Highest tenant revision seen. A projection without one does not lower it. */
  let tenantFloor = projection.tenantRevision ?? 0;
  let closed = false;
  let unfollow = () => {};

  const fromProjection = (key: string): Decision => {
    const index = graph.index.get(key);
    if (index === undefined)
      throw new FeaturesError('unknown-feature', `Feature "${key}" is not defined`);
    const known = own(projection.decisions, key);
    const definition = graph.definitions[index];
    const status = known?.status ?? 'unavailable';
    // The projection is not trusted to know the safe default.
    const value = known && status !== 'unavailable' ? known.value : definition.safeDefault;
    return Object.freeze({
      key,
      value,
      status,
      available: status !== 'unavailable',
      reason: known ? 'projected' : 'not-ready',
      source: known ? 'server' : 'definition',
      revision: projection.revision,
      ...(projection.tenantRevision === undefined
        ? {}
        : { tenantRevision: projection.tenantRevision }),
      ...(definition.kind === 'variant' ? { variant: value as string } : {}),
    });
  };
  const same = (a: Decision, b: Decision) =>
    a.available === b.available && jsonEqual(a.value, b.value);
  /** Keep the known decision while value and availability stay, so that its identity does. */
  const keep = (decision: Decision): Decision => {
    const known = snapshots.get(decision.key);
    if (known && same(known, decision)) return known;
    snapshots.set(decision.key, decision);
    return decision;
  };
  const local = graph.keys.filter((_, i) => graph.definitions[i].visibility === 'client-resolved');
  const isLocal = new Set(local);
  let following = false;
  /** Scope that decides local features now. */
  let source: FeatureReader<D> | undefined;
  const read = (key: string): Decision =>
    source && isLocal.has(key)
      ? keep(source.getSnapshot(key) as Decision)
      : (snapshots.get(key) ?? keep(fromProjection(key)));
  /** Tell listeners of the features that changed since they were last told. */
  const notify = () => {
    const jobs: (() => void)[] = [];
    for (const [key, active] of listeners) {
      const decision = read(key);
      const before = delivered.get(key);
      if (!before || same(before, decision)) continue;
      delivered.set(key, decision);
      for (const listener of active)
        jobs.push(() => {
          if (active.has(listener)) listener.call(decision);
        });
    }
    deliver(jobs);
  };
  const ofKind = (key: string, kind: string) => {
    const decision = read(key);
    if (graph.definitions[graph.index.get(key) as number].kind !== kind)
      throw new FeaturesError('wrong-kind', `Feature "${key}" is not ${kind}`);
    return decision;
  };
  // biome-ignore lint/suspicious/noExplicitAny: the public types follow from the definitions.
  type Loose = any;

  return Object.freeze<HydratedFeatures<D>>({
    manifest: graph.manifest as FeatureManifest<D>,
    isEnabled(key) {
      const { available, value } = ofKind(key, 'boolean');
      return available && value === true;
    },
    variant: (key) => ofKind(key, 'variant').value as Loose,
    value: (key) => read(key).value as Loose,
    evaluate(key) {
      // As a scope does, because nothing announces a later denial any more.
      if (closed) throw new FeaturesError('disposed', 'The hydrated features are disposed');
      if (!following || !isLocal.has(key)) return fromProjection(key) as Loose;
      return source ? source.evaluate(key) : (read(key) as Loose);
    },
    getSnapshot: (key) => read(key) as Loose,
    subscribe(key, call) {
      const now = read(key);
      if (closed) throw new FeaturesError('disposed', 'The hydrated features are disposed');
      const active = listeners.get(key) ?? new Set();
      listeners.set(key, active);
      if (!active.size) delivered.set(key, now);
      const listener = { call: call as Loose };
      active.add(listener);
      return () => {
        active.delete(listener);
      };
    },
    update(input) {
      if (closed) throw new FeaturesError('disposed', 'The hydrated features are disposed');
      const next = readProjection(manifest, input, options);
      const [old, now] = [projection, next];
      // Without a tenant revision, the server has no configuration of the tenant at hand.
      const tenant = (now.tenantRevision ?? 0) - (old.tenantRevision ?? 0);
      if (
        now.revision < old.revision ||
        (now.tenantRevision !== undefined && now.tenantRevision < tenantFloor) ||
        (now.revision === old.revision && (tenant < 0 || (tenant === 0 && now.nowMs < old.nowMs)))
      )
        return false;
      projection = next;
      tenantFloor = Math.max(tenantFloor, next.tenantRevision ?? 0);
      for (const key of graph.keys) if (!following || !isLocal.has(key)) keep(fromProjection(key));
      notify();
      return true;
    },
    follow(scope) {
      if (closed) throw new FeaturesError('disposed', 'The hydrated features are disposed');
      const stops: (() => void)[] = [];
      const stop = () => {
        for (const end of stops.splice(0)) end();
        // A later call of follow() has already taken over.
        if (unfollow !== stop) return;
        for (const key of local) read(key);
        source = undefined;
        unfollow = () => {};
      };
      try {
        for (const key of local) stops.push(scope.subscribe(key, notify));
      } catch (error) {
        for (const end of stops) end();
        throw error;
      }
      unfollow();
      unfollow = stop;
      following = true;
      source = scope;
      notify();
      return stop;
    },
    dispose() {
      closed = true;
      unfollow();
      for (const active of listeners.values()) active.clear();
      listeners.clear();
    },
  });
}
