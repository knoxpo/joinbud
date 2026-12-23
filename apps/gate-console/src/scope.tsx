// One project and environment, and maybe a tenant: what the pages below it share.
import type { FeatureManifest } from '@joinbud/gate';
import type { PolicyMap } from '@joinbud/gate/analysis';
import type { AdminClient } from '@joinbud/gate-admin';
import type { ControlScope, Permission, Revision } from '@joinbud/gate-server/control';
import { useInject, useSignalValue } from '@joinbud/react';
import { RouterOutlet, useRoute } from '@joinbud/react/router';
import { type ComponentType, createContext, useContext } from 'react';
import { Projects, Session, useLoad } from './api.ts';
import { Show } from './kit.tsx';
import type { Segments } from './policy.ts';
import type { Repeats } from './repeats.ts';
import type { Members } from './trial.ts';
import { orNothing, orUnseen, SHARED } from './words.ts';

/** What only this server adds to a revision. */
export type Published = Revision & {
  readonly members?: Members;
  readonly shared?: number;
  readonly repeats?: Repeats;
};

interface Place {
  readonly project: string;
  readonly environment: string;
  readonly tenant?: string | undefined;
}
interface State {
  readonly manifest: FeatureManifest;
  /** Newest revision, if anything was published. */
  readonly newest?: Published | undefined;
  /** Newest revision of the shared segments, where nothing was published yet. */
  readonly sharing?: Published | undefined;
  readonly permissions: readonly string[];
}
export interface Scope extends Place, State {
  readonly client: AdminClient;
  /** Reviews that production needs, for example. */
  readonly approvals: number;
  readonly defines: boolean;
  readonly content: PolicyMap;
  readonly kills: Revision['kills'];
  /** Segments that conditions can use here. */
  readonly segments: Segments;
  readonly members: Members;
  /** For requests that the client of the control plane does not have. */
  readonly at: ControlScope;
  can(permission: Permission | 'sync' | 'identities' | 'health'): boolean;
  /** Address of a page in the same scope. */
  href(path: string, query?: Readonly<Record<string, string>>): string;
  reload(): Promise<void>;
}

export const projectHref = (project: string, path = '') =>
  `/p/${encodeURIComponent(project)}${path}`;

export function scopeHref(
  { project, environment, tenant }: Place,
  path = '',
  query: Readonly<Record<string, string>> = {},
) {
  const search = new URLSearchParams({ ...(tenant === undefined ? {} : { tenant }), ...query });
  const base = `/p/${encodeURIComponent(project)}/e/${encodeURIComponent(environment)}`;
  return `${base}${path ? `/${path}` : ''}${search.size ? `?${search}` : ''}`;
}

const Context = createContext<Scope | undefined>(undefined);
export function useScope(): Scope {
  const scope = useContext(Context);
  if (!scope) throw new Error('no scope');
  return scope;
}

export function Scoped() {
  const session = useInject(Session);
  const overview = useSignalValue(useInject(Projects).value);
  const { match } = useRoute();
  const { project = '', environment = '' } = match.params;
  const tenant = match.queryParamMap.get('tenant') ?? undefined;
  const place = { project, environment, tenant };
  const at = { project, environment, ...(tenant === undefined ? {} : { tenantId: tenant }) };
  const client = session.client(at);
  const loaded = useLoad<State>(scopeHref(place), async () => {
    const access = ['access', project, environment, ...(tenant === undefined ? [] : [tenant])];
    const [permissions, manifest, config] = await Promise.all([
      session.send<string[]>('GET', `/admin/${access.map(encodeURIComponent).join('/')}`),
      client.manifest(),
      client.config().catch(orNothing),
    ]);
    const read = async (one: AdminClient, revision: number): Promise<Published> =>
      one.revision(revision);
    const newest = config && (await read(client, config.revision));
    const other = session.client({ project, environment: SHARED });
    const shared =
      newest || tenant !== undefined || environment === SHARED
        ? undefined
        : await other.config().catch(orUnseen);
    const sharing = shared && (await read(other, shared.revision));
    return { permissions, manifest, newest, sharing };
  });
  const details = overview?.projects.find(({ name }) => name === project);
  const { value: state } = loaded;
  const published = state?.newest ?? state?.sharing;
  const scope: Scope | undefined = state && {
    ...place,
    ...state,
    client,
    at,
    approvals:
      (environment === SHARED
        ? details?.sharedSegments
        : details?.environments.find(({ name }) => name === environment)
      )?.approvals ?? 0,
    defines: details?.defines ?? false,
    content: state.newest?.content ?? {},
    kills: state.newest?.kills ?? {},
    segments: published && 'segments' in published.config ? (published.config.segments ?? {}) : {},
    members: published?.members ?? {},
    can: (permission) => state.permissions.includes(permission),
    href: (path, query) => scopeHref(place, path, query),
    reload: loaded.reload,
  };
  return (
    <Context value={scope}>
      <Show loaded={loaded}>{() => null}</Show>
      <RouterOutlet />
    </Context>
  );
}

/** A page that appears once its scope has loaded, and starts anew in another scope. */
export const scoped = (Page: ComponentType) =>
  function ScopedPage() {
    const scope = useContext(Context);
    return scope && <Page key={scope.href('')} />;
  };
