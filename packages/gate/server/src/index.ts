import {
  type ConfigEnvelope,
  type FeatureDefinition,
  type FeatureManifest,
  type FeatureMap,
  type FeatureScope,
  FeaturesError,
  type SegmentMap,
} from '@joinbud/gate';
import { usedSegments } from '@joinbud/gate/analysis';
import type { Projection } from '@joinbud/gate/hydration';

/**
 * Settings of {@link projectFeatures}.
 * @typeParam D - Feature definitions.
 */
export interface ProjectionOptions<D extends FeatureMap = FeatureMap> {
  /** Features the page needs. Without it, every public feature is included. */
  readonly keys?: readonly (keyof D & string)[];
  /** Opaque name of the session or page. The client then refuses projections made for others. */
  readonly audience?: string;
}

/**
 * Collect the decisions a client may see, all of one revision and time. Only the value and
 * whether it may be used are included: no reasons, rules or context.
 *
 * Use one scope per request, created with `pinned: true`. The result belongs to that user, so
 * a page that contains it must not be cached for others.
 * @typeParam D - Feature definitions.
 * @param scope - Scope of the request.
 * @param options - Which features, and for whom.
 * @returns Plain JSON for `hydrateFeatures`.
 * @throws {@link FeaturesError} when `keys` names an unknown or a server-only feature.
 */
export function projectFeatures<D extends FeatureMap>(
  scope: FeatureScope<D>,
  options: ProjectionOptions<D> = {},
): Projection {
  const { manifest } = scope;
  const isPublic = (key: string) => {
    const visibility = Object.hasOwn(manifest.features, key)
      ? (manifest.features[key] as FeatureDefinition).visibility
      : undefined;
    return visibility === 'client-resolved' || visibility === 'server-resolved';
  };
  const secret = options.keys?.find((key) => !isPublic(key));
  if (secret !== undefined)
    throw new FeaturesError('invalid-options', `Feature "${secret}" is not public`);
  const keys = options.keys ?? Object.keys(manifest.features).filter(isPublic);
  const decisions = Object.values(scope.evaluateMany(keys));
  const { environment, tenantId, nowMs } = scope.context;
  // Any feature tells the revisions, also when none is included.
  const { revision, tenantRevision } = scope.lookup(Object.keys(manifest.features)[0] ?? '');
  return {
    format: 'joinbud-gate-projection',
    schemaVersion: 1,
    manifestId: manifest.id,
    environment,
    ...(tenantId ? { tenantId } : {}),
    revision,
    ...(tenantRevision === undefined ? {} : { tenantRevision }),
    nowMs,
    ...(options.audience ? { audience: options.audience } : {}),
    decisions: Object.fromEntries(
      decisions.map(({ key, value, status }) => [
        key,
        { value, status: status === 'error' ? 'unavailable' : status },
      ]),
    ),
  };
}

/**
 * Turn data into JSON that is safe inside a `<script type="application/json">` element.
 * @param data - Projection or client configuration.
 * @returns JSON without characters that could end the element.
 */
export const serializeForHtml = (data: Projection | ConfigEnvelope): string =>
  JSON.stringify(data).replace(
    /[<>&\u2028\u2029]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );

/**
 * Remove what a client must not see from a configuration: the policies of every feature that is
 * not `client-resolved`, and the segments that the others do not use. What remains, including the
 * conditions, is public.
 * @typeParam C - Project or tenant configuration.
 * @param manifest - Definitions of the configuration.
 * @param config - Accepted configuration.
 * @returns Configuration for a client's engine.
 * @throws {@link FeaturesError} when a client-resolved feature depends on one that is not,
 * because a client could then reach a different decision than the server, or uses a segment that is
 * a list, because everybody could read its members.
 */
export function clientConfig<C extends ConfigEnvelope & { readonly features: object }>(
  manifest: FeatureManifest,
  config: C,
): C {
  const features = Object.entries(manifest.features);
  const isPublic = (key: string) => manifest.features[key]?.visibility === 'client-resolved';
  for (const [key, { requires, group }] of features) {
    if (!isPublic(key)) continue;
    const others = [
      ...(requires ?? []).map(({ feature }) => feature),
      ...(group
        ? features.filter(([, f]) => f.group?.name === group.name).map(([other]) => other)
        : []),
    ];
    const secret = others.find((other) => !isPublic(other));
    if (secret !== undefined)
      throw new FeaturesError(
        'invalid-definitions',
        `Client-resolved feature "${key}" depends on "${secret}", which is not`,
      );
  }
  const policies = Object.fromEntries(
    Object.entries(config.features).filter(([key]) => isPublic(key)),
  );
  const { segments = {}, ...rest } = config as C & { readonly segments?: SegmentMap };
  const used = [...usedSegments(segments, Object.values(policies))].sort();
  const list = used.find((name) => segments[name] && 'identity' in segments[name]);
  if (list !== undefined)
    throw new FeaturesError(
      'invalid-config',
      `A client-resolved feature uses the list "${list}", whose members would be public`,
    );
  return {
    ...rest,
    schemaVersion: used.length ? 2 : 1,
    ...(used.length
      ? {
          segments: Object.fromEntries(
            used.map((name) => {
              const { description: _, ...segment } = segments[name];
              return [name, segment];
            }),
          ),
        }
      : {}),
    features: policies,
  } as unknown as C;
}
