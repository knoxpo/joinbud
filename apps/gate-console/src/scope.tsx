// One project and environment, and maybe a tenant: what the pages below it share.
import type { FeatureManifest } from '@joinbud/gate';
import type { PolicyMap } from '@joinbud/gate/analysis';
import { type AdminClient, AdminError } from '@joinbud/gate-admin';
import type { Permission, Revision } from '@joinbud/gate-server/control';
import { useInject, useSignalValue } from '@joinbud/react';
import { RouterLink, RouterOutlet, useRoute } from '@joinbud/react/router';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbSeparator,
} from '@joinbud/ui/breadcrumb';
import { Choice } from '@joinbud/ui/form-fields';
import { PageLinks } from '@joinbud/ui/page';
import { type ComponentType, createContext, useContext } from 'react';
import { Projects, Session, useLoad } from './api.ts';
import { Show } from './kit.tsx';
import { navigate } from './navigate.ts';

interface Place {
  readonly project: string;
  readonly environment: string;
  readonly tenant?: string | undefined;
}
interface State {
  readonly manifest: FeatureManifest;
  /** Newest revision, if anything was published. */
  readonly newest?: Revision | undefined;
  readonly permissions: readonly string[];
}
export interface Scope extends Place, State {
  readonly client: AdminClient;
  /** Reviews that production needs, for example. */
  readonly approvals: number;
  readonly defines: boolean;
  readonly content: PolicyMap;
  readonly kills: Revision['kills'];
  can(permission: Permission): boolean;
  /** Address of a page in the same scope. */
  href(path: string, query?: Readonly<Record<string, string>>): string;
  reload(): Promise<void>;
}

export function scopeHref(
  { project, environment, tenant }: Place,
  path = '',
  query: Readonly<Record<string, string>> = {},
) {
  const search = new URLSearchParams({ ...(tenant === undefined ? {} : { tenant }), ...query });
  const base = `/p/${encodeURIComponent(project)}/e/${encodeURIComponent(environment)}`;
  return `${base}${path ? `/${path}` : ''}${search.size ? `?${search}` : ''}`;
}

/** Not found is an answer, and not a failure. */
const orNothing = (error: unknown) => {
  if (error instanceof AdminError && error.code === 'not-found') return undefined;
  throw error;
};

const Context = createContext<Scope | undefined>(undefined);
export function useScope(): Scope {
  const scope = useContext(Context);
  if (!scope) throw new Error('no scope');
  return scope;
}

/** Pages of the scope, and the choice of a tenant. */
function ScopeBar({ tenants }: { tenants: readonly string[] }) {
  const { project, environment, tenant, href, can } = useScope();
  return (
    <div className="flex flex-col gap-3">
      <div className="flex min-h-8 flex-wrap items-center justify-between gap-3">
        <Breadcrumb>
          <BreadcrumbList>
            <BreadcrumbItem>
              <BreadcrumbLink
                render={<RouterLink href={`/p/${encodeURIComponent(project)}`} />}
                aria-label={`Project ${project}`}
              >
                {project}
              </BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator />
            <BreadcrumbItem className="font-medium text-foreground">{environment}</BreadcrumbItem>
          </BreadcrumbList>
        </Breadcrumb>
        {(tenants.length > 0 || tenant !== undefined) && (
          <Choice
            label="Tenant"
            hideLabel
            className="w-56"
            value={tenant ?? ''}
            onChange={(next) =>
              void navigate(scopeHref({ project, environment, tenant: next || undefined }))
            }
            options={[
              ['', 'No tenant, the whole project'],
              ...new Set([...tenants, ...(tenant === undefined ? [] : [tenant])]),
            ]}
          />
        )}
      </div>
      <PageLinks aria-label={`Pages of ${environment}`} className="border-b">
        <RouterLink href={href('')}>Features</RouterLink>
        <RouterLink href={href('drafts')}>Drafts</RouterLink>
        <RouterLink href={href('history')}>History</RouterLink>
        {can('audit') && <RouterLink href={href('audit')}>Audit log</RouterLink>}
      </PageLinks>
    </div>
  );
}

export function Scoped() {
  const session = useInject(Session);
  const overview = useSignalValue(useInject(Projects).value);
  const { match } = useRoute();
  const { project = '', environment = '' } = match.params;
  const tenant = match.queryParamMap.get('tenant') ?? undefined;
  const place = { project, environment, tenant };
  const client = session.client({
    project,
    environment,
    ...(tenant === undefined ? {} : { tenantId: tenant }),
  });
  const loaded = useLoad<State>(scopeHref(place), async () => {
    const access = ['access', project, environment, ...(tenant === undefined ? [] : [tenant])];
    const [permissions, manifest, config] = await Promise.all([
      session.send<string[]>('GET', `/admin/${access.map(encodeURIComponent).join('/')}`),
      client.manifest(),
      client.config().catch(orNothing),
    ]);
    const newest = config && (await client.revision(config.revision));
    return { permissions, manifest, newest };
  });
  const details = overview?.projects.find(({ name }) => name === project);
  const { value: state } = loaded;
  const scope: Scope | undefined = state && {
    ...place,
    ...state,
    client,
    approvals: details?.environments.find(({ name }) => name === environment)?.approvals ?? 0,
    defines: details?.defines ?? false,
    content: state.newest?.content ?? {},
    kills: state.newest?.kills ?? {},
    can: (permission) => state.permissions.includes(permission),
    href: (path, query) => scopeHref(place, path, query),
    reload: loaded.reload,
  };
  return (
    <Context value={scope}>
      <Show loaded={loaded}>{() => <ScopeBar tenants={details?.tenants ?? []} />}</Show>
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
