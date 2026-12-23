// What is around every page: the sidebar, and the bar with the project, the environment and the
// tenant.
import type { Permission } from '@joinbud/gate-server/control';
import { useInject, useSignalValue } from '@joinbud/react';
import { RouterLink, RouterOutlet } from '@joinbud/react/router';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbSeparator,
} from '@joinbud/ui/breadcrumb';
import { buttonVariants } from '@joinbud/ui/button';
import { Choice } from '@joinbud/ui/form-fields';
import {
  Sidebar,
  SidebarBack,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarProvider,
  SidebarTrigger,
} from '@joinbud/ui/sidebar';
import {
  BracesIcon,
  ChevronLeftIcon,
  FilePenIcon,
  HistoryIcon,
  KeyRoundIcon,
  LayersIcon,
  LayoutGridIcon,
  ScrollTextIcon,
  ShieldCheckIcon,
  ToggleLeftIcon,
  UsersIcon,
} from 'lucide-react';
import { type ReactNode, useEffect } from 'react';
import { Mark } from './access.tsx';
import { Projects, Session, useLoad } from './api.ts';
import { Find } from './find.tsx';
import { navigate, usePlace } from './navigate.ts';
import { projectHref, scopeHref } from './scope.tsx';
import { UserMenu } from './user.tsx';

type Place = ReturnType<typeof usePlace>;

/** A link of the sidebar. `within` marks it on the pages below it, too. */
const Item = ({
  href,
  icon,
  within,
  children,
}: {
  href: string;
  icon: ReactNode;
  within?: boolean;
  children: ReactNode;
}) => (
  <SidebarMenuButton
    render={<RouterLink href={href} {...(within ? { 'aria-current': 'true' as const } : {})} />}
  >
    {icon}
    {children}
  </SidebarMenuButton>
);

function EnvironmentLinks({ place }: { place: Place }) {
  const { project = '', environment = '', tenant, page } = place;
  const session = useInject(Session);
  const parts = ['access', project, environment, ...(tenant === undefined ? [] : [tenant])];
  const path = `/admin/${parts.map(encodeURIComponent).join('/')}`;
  const { value: permissions } = useLoad(path, () => session.send<Permission[]>('GET', path));
  const href = (path = '') => scopeHref({ project, environment, tenant }, path);
  return (
    <SidebarMenu>
      <Item href={href()} icon={<ToggleLeftIcon />} within={page === 'feature'}>
        Features
      </Item>
      <Item href={href('drafts')} icon={<FilePenIcon />} within={page === 'draft'}>
        Drafts
      </Item>
      <Item href={href('history')} icon={<HistoryIcon />}>
        History
      </Item>
      {permissions?.includes('audit') && (
        <Item href={href('audit')} icon={<ShieldCheckIcon />}>
          Audit log
        </Item>
      )}
    </SidebarMenu>
  );
}

function ProjectLinks({ project, place }: { project: string; place: Place }) {
  const overview = useSignalValue(useInject(Projects).value);
  const environments = overview?.projects.find(({ name }) => name === project)?.environments ?? [];
  return (
    <>
      <SidebarMenu>
        <Item href={projectHref(project)} icon={<LayoutGridIcon />}>
          Overview
        </Item>
        <Item
          href={projectHref(project, '/definitions')}
          icon={<BracesIcon />}
          within={place.page === 'definition'}
        >
          Definitions
        </Item>
      </SidebarMenu>
      <SidebarGroup label="Environments">
        {environments.map(({ name }) => (
          <Item key={name} href={scopeHref({ project, environment: name })} icon={<LayersIcon />}>
            {name}
          </Item>
        ))}
      </SidebarGroup>
    </>
  );
}

/** Leads one level up: from an environment to its project, which lists the environments, and from
 * a project to all of them. */
function Back({ place: { project = '', environment } }: { place: Place }) {
  const [href, name] =
    environment === undefined ? ['/', 'all projects'] : [projectHref(project), project];
  return (
    <SidebarBack link={<RouterLink href={href} aria-label={`Back to ${name}`} />}>
      {environment ?? project}
    </SidebarBack>
  );
}

function Navigation({ place }: { place: Place }) {
  const session = useInject(Session);
  const user = useSignalValue(session.user);
  return (
    <>
      <SidebarHeader>
        <RouterLink href="/" className="flex items-center gap-2 font-medium">
          <Mark /> JoinBud Gate
        </RouterLink>
      </SidebarHeader>
      <div className="px-2 pb-1 max-sm:hidden">
        <Find
          place={place}
          trigger={
            <button
              type="button"
              className="flex h-9 w-full items-center gap-3 rounded-lg border border-input bg-card px-3 text-left text-muted-foreground outline-none hover:border-foreground/30 focus-visible:ring-2 focus-visible:ring-ring"
            />
          }
        />
      </div>
      <SidebarContent aria-label="Main">
        {place.project !== undefined && <Back place={place} />}
        {place.project === undefined ? (
          <SidebarMenu>
            <Item href="/" icon={<LayoutGridIcon />}>
              Projects
            </Item>
          </SidebarMenu>
        ) : place.environment !== undefined ? (
          <EnvironmentLinks place={place} />
        ) : (
          <ProjectLinks project={place.project} place={place} />
        )}
        {user?.admin && (
          <SidebarGroup label="Server">
            <Item href="/people" icon={<UsersIcon />}>
              People
            </Item>
            <Item href="/keys" icon={<KeyRoundIcon />}>
              API keys
            </Item>
            <Item href="/journal" icon={<ScrollTextIcon />}>
              Journal
            </Item>
          </SidebarGroup>
        )}
      </SidebarContent>
      <SidebarFooter>
        <UserMenu />
      </SidebarFooter>
    </>
  );
}

const names: Readonly<Record<string, string>> = {
  home: 'Projects',
  people: 'People',
  keys: 'API keys',
  journal: 'Journal',
  account: 'Account settings',
  project: 'Overview',
  definitions: 'Definitions',
  definition: 'Definitions',
  features: 'Features',
  feature: 'Features',
  drafts: 'Drafts',
  draft: 'Drafts',
  history: 'History',
  audit: 'Audit log',
};

/** The name of the page, after the list it is from. */
function Trail({ place }: { place: Place }) {
  const { page, project = '', environment = '', tenant, feature, draft } = place;
  const name = names[page];
  const one = feature ?? draft?.slice(0, 8);
  const list =
    page === 'definition'
      ? projectHref(project, '/definitions')
      : scopeHref({ project, environment, tenant }, page === 'draft' ? 'drafts' : '');
  return (
    <Breadcrumb className={`min-w-0 justify-self-center ${page === 'home' ? 'max-sm:hidden' : ''}`}>
      <BreadcrumbList className="flex-nowrap">
        {one === undefined ? (
          <BreadcrumbItem className="text-foreground">{name}</BreadcrumbItem>
        ) : (
          <>
            <BreadcrumbItem className="max-sm:hidden">
              <BreadcrumbLink render={<RouterLink href={list} />}>{name}</BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator className="max-sm:hidden">/</BreadcrumbSeparator>
            <BreadcrumbItem className="min-w-0 text-foreground">
              <span className="truncate">{one}</span>
            </BreadcrumbItem>
          </>
        )}
      </BreadcrumbList>
    </Breadcrumb>
  );
}

/** Chooses the project, the environment and the tenant. */
function Switchers({ place, className }: { place: Place; className?: string }) {
  const { project, environment, tenant, page } = place;
  const overview = useSignalValue(useInject(Projects).value);
  const known = overview?.projects.find(({ name }) => name === project);
  const tenants = [...new Set([...(known?.tenants ?? []), ...(tenant ? [tenant] : [])])];
  // A feature or a draft of one environment may not exist in another one.
  const same = ['drafts', 'history', 'audit'].includes(page) ? page : '';
  const look = { plain: true, hideLabel: true, className: `w-auto min-w-0 ${className ?? ''}` };
  return (
    <>
      <Choice
        {...look}
        label="Switch project"
        value={project ?? ''}
        onChange={(next) => void navigate(next ? projectHref(next) : '/')}
        options={[
          ['', 'All projects'],
          ...new Set([
            ...(overview?.projects.map(({ name }) => name) ?? []),
            ...(project === undefined ? [] : [project]),
          ]),
        ]}
      />
      {project !== undefined && environment !== undefined && (
        <Choice
          {...look}
          label="Switch environment"
          value={environment}
          onChange={(next) =>
            void navigate(scopeHref({ project, environment: next, tenant }, same))
          }
          options={[
            ...new Set([...(known?.environments.map(({ name }) => name) ?? []), environment]),
          ]}
        />
      )}
      {project !== undefined && environment !== undefined && tenants.length > 0 && (
        <Choice
          {...look}
          label="Tenant"
          value={tenant ?? ''}
          onChange={(next) =>
            void navigate(scopeHref({ project, environment, tenant: next || undefined }, same))
          }
          options={[['', 'No tenant'], ...tenants]}
        />
      )}
    </>
  );
}

/** The page above this one, where the arrow of a phone leads. */
function above({ page, project = '', environment = '', tenant }: Place): string {
  if (page === 'feature') return scopeHref({ project, environment, tenant });
  if (page === 'draft') return scopeHref({ project, environment, tenant }, 'drafts');
  if (page === 'definition') return projectHref(project, '/definitions');
  return project && page !== 'project' ? projectHref(project) : '/';
}

function Bar({ place }: { place: Place }) {
  const home = place.page === 'home';
  return (
    <header className="sticky top-0 z-10 grid h-14 grid-cols-[1fr_auto_1fr] items-center gap-2 border-b bg-background px-3 sm:max-lg:grid-cols-[auto_1fr_auto] lg:px-4">
      <div className="flex min-w-0 items-center gap-1">
        {!home && (
          <RouterLink
            href={above(place)}
            aria-label="Back"
            className={`${buttonVariants({ variant: 'ghost', size: 'icon' })} size-9 sm:hidden`}
          >
            <ChevronLeftIcon />
          </RouterLink>
        )}
        <SidebarTrigger className="max-sm:hidden" />
        <span className="mx-1 h-5 border-l max-sm:hidden lg:hidden" />
        <div className="flex min-w-0 items-center gap-1 max-sm:hidden">
          <Switchers place={place} />
        </div>
      </div>
      <Trail place={place} />
      {home && (
        <div className="sm:hidden">
          <Switchers place={place} />
        </div>
      )}
    </header>
  );
}

export function Shell() {
  const projects = useInject(Projects);
  const place = usePlace();
  useEffect(() => {
    projects.activate();
    return () => projects.deactivate();
  }, [projects]);
  return (
    <SidebarProvider>
      <a
        className="sr-only z-50 rounded-lg bg-card px-4 py-2 focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
        href="#main"
      >
        Skip to content
      </a>
      <Sidebar
        title="Navigation"
        above={
          <Switchers
            place={place}
            className="**:data-[slot=select-trigger]:rounded-full **:data-[slot=select-trigger]:border-border **:data-[slot=select-trigger]:bg-popover"
          />
        }
        find={
          <>
            <Find
              place={place}
              trigger={
                <button
                  type="button"
                  className="flex h-9 items-center gap-2 rounded-md px-3 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                />
              }
            />
            <span className="mx-1 h-5 border-l" />
          </>
        }
      >
        <Navigation place={place} />
      </Sidebar>
      <div className="flex min-w-0 flex-1 flex-col">
        <Bar place={place} />
        <main id="main" tabIndex={-1} className="outline-none">
          <div className="mx-auto flex max-w-6xl flex-col gap-8 px-4 py-6 max-sm:pb-28 md:px-8">
            <RouterOutlet />
          </div>
        </main>
      </div>
    </SidebarProvider>
  );
}
