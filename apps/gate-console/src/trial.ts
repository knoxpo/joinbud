// Decides features for a person that somebody describes, with the engine applications use.
import {
  configured,
  createFeatures,
  type EvaluationContext,
  type FeatureConfig,
  type FeatureManifest,
  type FeatureScope,
  type ScopeOptions,
  type TenantConfig,
} from '@joinbud/gate';
import type { PolicyMap } from '@joinbud/gate/analysis';
import { canonicalJson } from '@joinbud/gate/schema';
import { type AdminClient, AdminError } from '@joinbud/gate-admin';
import type { ControlScope, Revision } from '@joinbud/gate-server/control';

type Preferences = NonNullable<ScopeOptions['preferences']>;
type Value = Preferences[string];

export interface Person {
  /** Without a time, it is now. The environment is the one that is tried. */
  readonly context: Omit<EvaluationContext, 'environment' | 'nowMs'> & { readonly nowMs?: number };
  /** What they chose in Labs. */
  readonly preferences?: Preferences;
}
/** A person, with the values some features should have for them. */
export interface SavedTest extends Person {
  readonly name: string;
  readonly savedBy: string;
  readonly atMs: number;
  readonly expect: Preferences;
}

type Published = Pick<Revision, 'revision' | 'kills' | 'config'>;
/** What is in effect in an environment. */
export interface Setup {
  readonly project: string;
  readonly environment: string;
  readonly manifest: FeatureManifest;
  readonly published?: Published | undefined;
  readonly tenants: Readonly<Record<string, Published>>;
}

/** Reads what is in effect. A tenant that nothing was published for has no rules of its own. */
export async function loadSetup(
  client: (scope: ControlScope) => AdminClient,
  scope: ControlScope,
  tenants: readonly (string | undefined)[] = [],
): Promise<Setup> {
  const { project, environment } = scope;
  const read = async (one: AdminClient) => {
    const config = await one.config().catch((error) => {
      if (error instanceof AdminError && error.code === 'not-found') return undefined;
      throw error;
    });
    return config && one.revision(config.revision);
  };
  const names = [...new Set(tenants)].flatMap((name) => name ?? []);
  const shared = client({ project, environment });
  const [manifest, published, ...own] = await Promise.all([
    shared.manifest(),
    read(shared),
    ...names.map((tenantId) => read(client({ project, environment, tenantId }))),
  ]);
  return {
    ...{ project, environment, manifest, published },
    tenants: Object.fromEntries(
      own.flatMap((revision, i) => (revision ? [[names[i], revision]] : [])),
    ),
  };
}

/** The same environment as if a draft were published. Kill switches stay, as on the server. */
export function withDraft(setup: Setup, content: PolicyMap, tenant?: string): Setup {
  const { project, environment, manifest, published, tenants } = setup;
  const old = tenant === undefined ? published : tenants[tenant];
  const kills = old?.kills ?? {};
  const features: Record<string, object> = { ...content };
  for (const [key, { untilMs }] of Object.entries(kills))
    if (Object.hasOwn(manifest.features, key))
      features[key] = {
        ...features[key],
        ...(tenant === undefined
          ? { killSwitch: true, ...(untilMs === undefined ? {} : { killSwitchUntilMs: untilMs }) }
          : { deny: true }),
      };
  const revision = (old?.revision ?? 0) + 1;
  const config = {
    schemaVersion: 1,
    project,
    environment,
    ...(tenant === undefined ? {} : { tenantId: tenant }),
    manifestId: manifest.id,
    revision,
    issuedAtMs: Date.now(),
    features,
  } as FeatureConfig | TenantConfig;
  const next = { revision, kills, config };
  return tenant === undefined
    ? { ...setup, published: next }
    : { ...setup, tenants: { ...tenants, [tenant]: next } };
}

/** @throws `FeaturesError` when a configuration or the person is not valid. */
export function scopeFor(setup: Setup, { context, preferences }: Person): FeatureScope {
  const { project, environment, manifest, published, tenants } = setup;
  const features = createFeatures({
    definitions: manifest,
    project: configured(project),
    environment,
    ...(published ? { config: published.config } : {}),
  });
  const { tenantId } = context;
  const own =
    tenantId !== undefined && Object.hasOwn(tenants, tenantId) ? tenants[tenantId] : undefined;
  if (own && !features.apply(own.config, tenantId).ok) throw new Error('invalid tenant');
  return features.scope(
    { ...context, environment, nowMs: context.nowMs ?? Date.now() },
    preferences ? { preferences } : {},
  );
}

export interface Miss {
  readonly feature: string;
  readonly expected: Value;
  readonly actual: Value;
}
/** The features that have another value than a test expects. */
export function check(setup: Setup, test: Pick<SavedTest, 'expect' | keyof Person>): Miss[] {
  const scope = scopeFor(setup, test);
  return Object.entries(test.expect).flatMap(([feature, expected]) => {
    const actual = scope.lookup(feature).value;
    return canonicalJson(actual) === canonicalJson(expected) ? [] : [{ feature, expected, actual }];
  });
}
