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
  BookOpenIcon,
  BracesIcon,
  CircleUserIcon,
  FilePenIcon,
  HistoryIcon,
  KeyRoundIcon,
  LayersIcon,
  LayoutGridIcon,
  LogOutIcon,
  ScrollTextIcon,
  ShieldCheckIcon,
  ToggleLeftIcon,
  UsersIcon,
} from 'lucide-react';
import { type ReactNode, useEffect } from 'react';
import { Mark } from './access.tsx';
import { Projects, Session, useLoad } from './api.ts';
import { navigate, usePlace } from './navigate.ts';
import { scopeHref } from './scope.tsx';

type Place = ReturnType<typeof usePlace>;

const projectHref = (project: string, path = '') => `/p/${encodeURIComponent(project)}${path}`;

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
    <SidebarGroup label={environment}>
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
    </SidebarGroup>
  );
}

function ProjectLinks({ project, place }: { project: string; place: Place }) {
  const overview = useSignalValue(useInject(Projects).value);
  const environments = overview?.projects.find(({ name }) => name === project)?.environments ?? [];
  return (
    <>
      <SidebarBack link={<RouterLink href="/" aria-label="All projects" />}>{project}</SidebarBack>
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
      {place.environment === undefined ? (
        <SidebarGroup label="Environments">
          {environments.map(({ name }) => (
            <Item key={name} href={scopeHref({ project, environment: name })} icon={<LayersIcon />}>
              {name}
            </Item>
          ))}
        </SidebarGroup>
      ) : (
        <EnvironmentLinks place={place} />
      )}
    </>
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
      <SidebarContent aria-label="Main">
        {place.project === undefined ? (
          <SidebarMenu>
            <Item href="/" icon={<LayoutGridIcon />}>
              Projects
            </Item>
          </SidebarMenu>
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
        <SidebarMenu>
          <Item href="/account" icon={<CircleUserIcon />}>
            <span>
              <span className="sr-only">Account of </span>
              {user?.name}
            </span>
          </Item>
          <SidebarMenuButton onClick={() => void session.signOut()}>
            <LogOutIcon />
            Sign out
          </SidebarMenuButton>
        </SidebarMenu>
      </SidebarFooter>
    </>
  );
}

const names: Readonly<Record<string, string>> = {
  home: 'Projects',
  people: 'People',
  keys: 'API keys',
  journal: 'Journal',
  account: 'Account',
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
    <Breadcrumb className="min-w-0 max-lg:hidden">
      <BreadcrumbList className="flex-nowrap">
        {one === undefined ? (
          <BreadcrumbItem className="text-foreground">{name}</BreadcrumbItem>
        ) : (
          <>
            <BreadcrumbItem>
              <BreadcrumbLink render={<RouterLink href={list} />}>{name}</BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator>/</BreadcrumbSeparator>
            <BreadcrumbItem className="min-w-0 text-foreground">
              <span className="truncate">{one}</span>
            </BreadcrumbItem>
          </>
        )}
      </BreadcrumbList>
    </Breadcrumb>
  );
}

function Bar({ place }: { place: Place }) {
  const { project, environment, tenant, page } = place;
  const overview = useSignalValue(useInject(Projects).value);
  const known = overview?.projects.find(({ name }) => name === project);
  const tenants = [...new Set([...(known?.tenants ?? []), ...(tenant ? [tenant] : [])])];
  // A feature or a draft of one environment may not exist in another one.
  const same = ['drafts', 'history', 'audit'].includes(page) ? page : '';
  return (
    <header className="sticky top-0 z-10 flex min-h-14 flex-wrap items-center gap-x-1 border-b bg-background px-3 py-2 lg:grid lg:grid-cols-[1fr_auto_1fr] lg:px-4">
      <div className="flex min-w-0 flex-wrap items-center gap-1">
        <SidebarTrigger />
        <Choice
          plain
          hideLabel
          label="Switch project"
          className="w-auto"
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
          <>
            <Choice
              plain
              hideLabel
              label="Switch environment"
              className="w-auto"
              value={environment}
              onChange={(next) =>
                void navigate(scopeHref({ project, environment: next, tenant }, same))
              }
              options={[
                ...new Set([...(known?.environments.map(({ name }) => name) ?? []), environment]),
              ]}
            />
            {tenants.length > 0 && (
              <Choice
                plain
                hideLabel
                label="Tenant"
                className="w-auto"
                value={tenant ?? ''}
                onChange={(next) =>
                  void navigate(
                    scopeHref({ project, environment, tenant: next || undefined }, same),
                  )
                }
                options={[['', 'No tenant'], ...tenants]}
              />
            )}
          </>
        )}
      </div>
      <Trail place={place} />
      <a
        className={`${buttonVariants({ variant: 'ghost' })} ml-auto max-md:hidden`}
        href="https://joinbud.knoxpo.com/docs/gate/"
        target="_blank"
        rel="noreferrer"
      >
        <BookOpenIcon />
        Docs
      </a>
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
      <Sidebar title="Navigation">
        <Navigation place={place} />
      </Sidebar>
      <div className="flex min-w-0 flex-1 flex-col">
        <Bar place={place} />
        <main id="main" tabIndex={-1} className="outline-none">
          <div className="mx-auto flex max-w-6xl flex-col gap-8 px-4 py-6 md:px-8">
            <RouterOutlet />
          </div>
        </main>
      </div>
    </SidebarProvider>
  );
}
