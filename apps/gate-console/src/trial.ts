// Decides features for a person that somebody describes, with the engine applications use.
import {
  configured,
  createFeatures,
  type EvaluationContext,
  type FeatureConfig,
  type FeatureManifest,
  type FeatureScope,
  type ScopeOptions,
  type SegmentMap,
  type TenantConfig,
} from '@joinbud/gate';
import type { PolicyMap } from '@joinbud/gate/analysis';
import { canonicalJson } from '@joinbud/gate/schema';
import { type AdminClient, AdminError } from '@joinbud/gate-admin';
import type { ControlScope, Draft, Revision } from '@joinbud/gate-server/control';
import { controlPath } from './api.ts';
import { own, type Segments } from './policy.ts';
import type { Repeats } from './repeats.ts';
import { orUnseen, SHARED } from './words.ts';

type Preferences = NonNullable<ScopeOptions['preferences']>;
type Value = Preferences[string];

/** What the server knows about the members of a list, besides the list itself. */
export type Members = Readonly<Record<string, { readonly hash: string; readonly count: number }>>;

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

type Published = Pick<Revision, 'revision' | 'kills' | 'config'> & { readonly shared?: number };
/** What is in effect in an environment. */
export interface Setup {
  readonly project: string;
  readonly environment: string;
  readonly manifest: FeatureManifest;
  readonly published?: Published | undefined;
  readonly tenants: Readonly<Record<string, Published>>;
  /** Segments that all environments share, with their members, where nothing was published yet. */
  readonly sharing?: SegmentMap | undefined;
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
    // Only the configuration has the members of lists.
    return config && { ...(await one.revision(config.revision)), config };
  };
  const names = [...new Set(tenants)].flatMap((name) => name ?? []);
  const own = client({ project, environment });
  const [manifest, published, ...theirs] = await Promise.all([
    own.manifest(),
    read(own),
    ...names.map((tenantId) => read(client({ project, environment, tenantId }))),
  ]);
  const sharing = published
    ? undefined
    : await client({ project, environment: SHARED }).config().catch(orUnseen);
  return {
    ...{
      project,
      environment,
      manifest,
      published,
      sharing: sharing && 'segments' in sharing ? sharing.segments : undefined,
    },
    tenants: Object.fromEntries(
      theirs.flatMap((revision, i) => (revision ? [[names[i], revision]] : [])),
    ),
  };
}

/** A change request as the server has it. */
export type ServerDraft = Draft & {
  /** Members that it proposes for lists. */
  readonly members?: Members;
  /** Hashes of the lists that these members replace. */
  readonly replaces?: Readonly<Record<string, string | null>>;
  readonly repeats?: Repeats;
};

const segmentsOf = (published: Published | undefined) =>
  published && 'segments' in published.config ? published.config.segments : undefined;

/** The segments of an environment if a draft were published, with their members. */
export async function segmentsWith(
  { published, sharing }: Setup,
  { segments = {}, members = {} }: { readonly segments?: Segments; readonly members?: Members },
  read: (name: string) => Promise<{ readonly members: readonly string[] }>,
): Promise<SegmentMap> {
  const now = segmentsOf(published) ?? sharing ?? {};
  if (sharing || published?.shared !== undefined) return now;
  const filled = Object.entries(segments).map(async ([name, segment]) => {
    if ('if' in segment || 'members' in segment) return [name, segment] as const;
    const proposed = own(members, name);
    const old = own(now, name);
    const same = old && 'members' in old && old.identity === segment.identity;
    return [
      name,
      { ...segment, members: proposed ? (await read(name)).members : same ? old.members : [] },
    ] as const;
  });
  return Object.fromEntries(await Promise.all(filled));
}

interface ProposedMembers {
  readonly members: readonly string[];
  /** Those of the list when somebody proposed them. */
  readonly replaces: readonly string[];
}

/** What members a draft proposes for a list. */
export const proposedBy =
  (session: { send<T>(method: string, path: string): Promise<T> }, at: ControlScope, id: string) =>
  async (name: string): Promise<ProposedMembers> => {
    const path = `${controlPath(at)}/drafts/${encodeURIComponent(id)}/members`;
    return session.send('GET', `${path}/${encodeURIComponent(name)}`);
  };

/** The same environment as if a draft were published. Kill switches stay, as on the server. */
export function withDraft(
  setup: Setup,
  content: PolicyMap,
  tenant?: string,
  segments: SegmentMap = segmentsOf(setup.published) ?? setup.sharing ?? {},
): Setup {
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
  const listed = tenant === undefined && Object.keys(segments).length > 0;
  const config = {
    schemaVersion: listed ? 2 : 1,
    project,
    environment,
    ...(tenant === undefined ? {} : { tenantId: tenant }),
    manifestId: manifest.id,
    revision,
    issuedAtMs: Date.now(),
    ...(listed ? { segments } : {}),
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
  const theirs =
    tenantId !== undefined && Object.hasOwn(tenants, tenantId) ? tenants[tenantId] : undefined;
  if (theirs && !features.apply(theirs.config, tenantId).ok) throw new Error('invalid tenant');
  return features.scope(
    { ...context, environment, nowMs: context.nowMs ?? Date.now() },
    preferences ? { preferences } : {},
  );
}

/** The segments somebody is in. The engine decides it, with a feature for each segment. */
export function segmentsFor(setup: Setup, { context }: Person): string[] {
  const segments = segmentsOf(setup.published) ?? setup.sharing ?? {};
  const names = Object.keys(segments);
  if (!names.length) return [];
  const probe = { kind: 'boolean', default: false, safeDefault: false } as const;
  const { project, environment, manifest } = setup;
  const probes = Object.fromEntries(names.map((_, i) => [`s${i}`, probe]));
  const scope = scopeFor(
    withDraft(
      { project, environment, manifest: { ...manifest, features: probes }, tenants: {} },
      Object.fromEntries(
        names.map((segment, i) => [
          `s${i}`,
          { ruleAssignments: [{ id: 'in', if: { segment }, value: true }] },
        ]),
      ),
      undefined,
      segments,
    ),
    { context },
  );
  return names.filter((_, i) => scope.lookup(`s${i}`).value === true);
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
