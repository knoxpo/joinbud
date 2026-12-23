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
  Building2Icon,
  CalendarClockIcon,
  CalendarDaysIcon,
  ChartColumnIcon,
  ChevronLeftIcon,
  ContactIcon,
  EyeIcon,
  FilePenIcon,
  FlaskConicalIcon,
  GitCompareArrowsIcon,
  HistoryIcon,
  KeyRoundIcon,
  LayersIcon,
  LayoutGridIcon,
  PlugIcon,
  RecycleIcon,
  RocketIcon,
  RulerIcon,
  ScrollTextIcon,
  SettingsIcon,
  ShieldCheckIcon,
  SplitIcon,
  TagIcon,
  TestTubeIcon,
  ToggleLeftIcon,
  UsersIcon,
  UsersRoundIcon,
  WorkflowIcon,
} from 'lucide-react';
import { type ReactNode, useEffect } from 'react';
import { Mark } from './access.tsx';
import { Projects, Session, useLoad } from './api.ts';
import { Find } from './find.tsx';
import { navigate, usePlace } from './navigate.ts';
import { projectHref, scopeHref } from './scope.tsx';
import { UserMenu } from './user.tsx';
import { placeName, SHARED } from './words.ts';

type Place = ReturnType<typeof usePlace>;

/** A link of the sidebar. `within` marks it on the pages below it, too. */
const Item = ({
  href,
  icon,
  within,
  count = 0,
  children,
}: {
  href: string;
  icon: ReactNode;
  within?: boolean;
  /** How many wait there. */
  count?: number;
  children: ReactNode;
}) => (
  <SidebarMenuButton
    render={<RouterLink href={href} {...(within ? { 'aria-current': 'true' as const } : {})} />}
  >
    {icon}
    {children}
    {count > 0 && (
      <span className="ml-auto text-xs text-muted-foreground tabular-nums">
        {count}
        <span className="sr-only"> waiting</span>
      </span>
    )}
  </SidebarMenuButton>
);

function EnvironmentLinks({ place }: { place: Place }) {
  const { project = '', environment = '', tenant, page, draft } = place;
  const session = useInject(Session);
  const parts = ['access', project, environment, ...(tenant === undefined ? [] : [tenant])];
  const path = `/admin/${parts.map(encodeURIComponent).join('/')}`;
  const { value: permissions } = useLoad(path, () => session.send<Permission[]>('GET', path));
  const href = (path = '') => scopeHref({ project, environment, tenant }, path);
  // Counted again on every page, because that is where somebody changes it.
  const { value: drafts = [] } = useLoad(`${path} ${page} ${draft}`, () =>
    session
      .client({ project, environment, ...(tenant === undefined ? {} : { tenantId: tenant }) })
      .drafts(),
  );
  const planned = drafts.filter(({ schedule }) => schedule).length;
  return (
    <>
      <SidebarMenu>
        {environment !== SHARED && (
          <Item href={href()} icon={<ToggleLeftIcon />} within={page === 'feature'}>
            Features
          </Item>
        )}
        {tenant === undefined && (
          <Item
            href={href('segments')}
            icon={<UsersRoundIcon />}
            within={page === 'segment' || (environment === SHARED && page === 'features')}
          >
            Segments
          </Item>
        )}
        {tenant === undefined && environment !== SHARED && (
          <Item href={href('identities')} icon={<ContactIcon />}>
            Identities
          </Item>
        )}
      </SidebarMenu>
      <SidebarGroup label="Changes">
        <Item
          href={href('change-requests')}
          icon={<FilePenIcon />}
          within={page === 'draft' || page === 'closed'}
          count={drafts.length - planned}
        >
          Change requests
        </Item>
        <Item href={href('scheduled')} icon={<CalendarClockIcon />} count={planned}>
          Scheduled
        </Item>
        {tenant === undefined && environment !== SHARED && (
          <Item href={href('calendar')} icon={<CalendarDaysIcon />}>
            Calendar
          </Item>
        )}
        <Item href={href('history')} icon={<HistoryIcon />}>
          History
        </Item>
        {permissions?.includes('audit') && (
          <Item href={href('audit')} icon={<ShieldCheckIcon />}>
            Audit log
          </Item>
        )}
      </SidebarGroup>
      {tenant === undefined && environment !== SHARED && (
        <SidebarGroup label="Data">
          <Item href={href('experiments')} icon={<SplitIcon />} within={page === 'experiment'}>
            Experiments
          </Item>
          <Item href={href('metrics')} icon={<RulerIcon />}>
            Metrics
          </Item>
          <Item href={href('integrations')} icon={<PlugIcon />}>
            Integrations
          </Item>
        </SidebarGroup>
      )}
    </>
  );
}

function ProjectLinks({ project, page }: { project: string; page: string }) {
  const overview = useSignalValue(useInject(Projects).value);
  const shared = overview?.projects.find(({ name }) => name === project)?.sharedSegments;
  const href = (path: string) => projectHref(project, path);
  return (
    <>
      <SidebarMenu>
        <Item href={href('')} icon={<ChartColumnIcon />}>
          Overview
        </Item>
        <Item href={href('/features')} icon={<ToggleLeftIcon />} within={page === 'definition'}>
          Features
        </Item>
        <Item href={href('/lifecycle')} icon={<RecycleIcon />}>
          Lifecycle
        </Item>
        <Item
          href={href('/compare')}
          icon={<GitCompareArrowsIcon />}
          within={page.startsWith('compare')}
        >
          Compare
        </Item>
      </SidebarMenu>
      <SidebarGroup label="Who gets what">
        <Item
          href={href('/targeting')}
          icon={<TagIcon />}
          within={page === 'capabilities' || page === 'rules'}
        >
          Targeting
        </Item>
        {shared && (
          <Item
            href={scopeHref({ project, environment: SHARED }, 'segments')}
            icon={<UsersRoundIcon />}
          >
            Segments
          </Item>
        )}
        <Item href={href('/labs')} icon={<FlaskConicalIcon />}>
          Labs
        </Item>
        <Item href={href('/relations')} icon={<WorkflowIcon />}>
          Relations
        </Item>
        <Item href={href('/visibility')} icon={<EyeIcon />}>
          Visibility
        </Item>
        <Item href={href('/test')} icon={<TestTubeIcon />}>
          Test
        </Item>
      </SidebarGroup>
      <SidebarGroup label="Project">
        <Item href={href('/environments')} icon={<LayersIcon />}>
          Environments
        </Item>
        <Item href={href('/tenants')} icon={<Building2Icon />} within={page === 'tenant'}>
          Tenants
        </Item>
        <Item href={href('/calendar')} icon={<CalendarDaysIcon />}>
          Calendar
        </Item>
        <Item href={href('/pipelines')} icon={<RocketIcon />}>
          Pipelines
        </Item>
        <Item href={href('/integrations')} icon={<PlugIcon />}>
          Integrations
        </Item>
        <Item href={href('/audit')} icon={<ShieldCheckIcon />}>
          Audit log
        </Item>
        <Item href={href('/settings')} icon={<SettingsIcon />}>
          Settings
        </Item>
      </SidebarGroup>
    </>
  );
}

/** The page above this one, and its name. */
function above({ page, project = '', environment, tenant }: Place): [href: string, name: string] {
  const tenants = projectHref(project, '/tenants');
  if (environment !== undefined) {
    const scope = { project, environment, tenant };
    if (page === 'feature') return [scopeHref(scope), 'features'];
    if (page === 'segment') return [scopeHref(scope, 'segments'), 'segments'];
    if (page === 'experiment') return [scopeHref(scope, 'experiments'), 'experiments'];
    if (page === 'draft') return [scopeHref(scope, 'change-requests'), 'change requests'];
    return listOf(project, environment, tenant);
  }
  if (page === 'definition') return [projectHref(project, '/features'), 'features'];
  if (page === 'tenant') return [tenants, 'tenants'];
  return project && page !== 'project' ? [projectHref(project), project] : ['/', 'all projects'];
}

/** Where the environments are listed, of a project or of a tenant. */
const listOf = (
  project: string,
  environment: string,
  tenant: string | undefined,
): [href: string, name: string] =>
  environment === SHARED
    ? [projectHref(project), project]
    : tenant === undefined
      ? [projectHref(project, '/environments'), 'environments']
      : [projectHref(project, `/tenants/${encodeURIComponent(tenant)}`), tenant];

/** Leads one level up: from an environment to the list it is in, and from a project to all. */
function Back({ place: { project = '', environment, tenant } }: { place: Place }) {
  const [href, name] =
    environment === undefined
      ? (['/', 'all projects'] as const)
      : listOf(project, environment, tenant);
  return (
    <SidebarBack link={<RouterLink href={href} aria-label={`Back to ${name}`} />}>
      {environment === undefined
        ? project
        : tenant === undefined
          ? placeName(environment)
          : `${tenant} in ${environment}`}
    </SidebarBack>
  );
}

function Navigation({ place }: { place: Place }) {
  const session = useInject(Session);
  const user = useSignalValue(session.user);
  return (
    <>
      <SidebarHeader>
        <RouterLink href="/" className="flex items-center gap-2 font-semibold tracking-tight">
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
          <ProjectLinks project={place.project} page={place.page} />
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
  environments: 'Environments',
  tenants: 'Tenants',
  tenant: 'Tenants',
  definitions: 'Features',
  definition: 'Features',
  attributes: 'Targeting',
  capabilities: 'Targeting',
  rules: 'Targeting',
  labs: 'Labs',
  relations: 'Relations',
  visibility: 'Visibility',
  test: 'Test',
  settings: 'Settings',
  features: 'Features',
  feature: 'Features',
  segments: 'Segments',
  segment: 'Segments',
  identities: 'Identities',
  experiments: 'Experiments',
  experiment: 'Experiments',
  metrics: 'Metrics',
  drafts: 'Change requests',
  closed: 'Change requests',
  draft: 'Change requests',
  scheduled: 'Scheduled',
  calendar: 'Calendar',
  'project-calendar': 'Calendar',
  lifecycle: 'Lifecycle',
  compare: 'Compare',
  'compare-feature': 'Compare',
  'compare-people': 'Compare',
  pipelines: 'Pipelines',
  integrations: 'Integrations',
  connections: 'Integrations',
  'project-audit': 'Audit log',
  history: 'History',
  audit: 'Audit log',
};

/** The name of the page, after the list it is from. */
function Trail({ place }: { place: Place }) {
  const { page, tenant, feature, segment, experiment, draft } = place;
  const name = names[page];
  const one =
    feature ??
    segment ??
    experiment ??
    draft?.slice(0, 8) ??
    (page === 'tenant' ? tenant : undefined);
  const [list] = above(place);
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
  const same =
    { drafts: 'change-requests', closed: 'change-requests/closed' }[page] ??
    (['segments', 'identities', 'scheduled', 'history', 'audit'].includes(page) ? page : '');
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
      {project !== undefined && environment !== undefined && environment !== SHARED && (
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
      {project !== undefined &&
        environment !== undefined &&
        environment !== SHARED &&
        tenants.length > 0 && (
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

function Bar({ place }: { place: Place }) {
  const home = place.page === 'home';
  const [up, upName] = above(place);
  return (
    <header className="sticky top-0 z-10 grid h-14 grid-cols-[1fr_auto_1fr] items-center gap-2 border-b bg-background px-3 sm:max-lg:grid-cols-[auto_1fr_auto] lg:px-4">
      <div className="flex min-w-0 items-center gap-1">
        {!home && (
          <RouterLink
            href={up}
            aria-label={`Back to ${upName}`}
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
