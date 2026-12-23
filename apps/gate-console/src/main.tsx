import { createInjector } from '@joinbud/di';
import { InjectionProvider, useInject, useSignalValue } from '@joinbud/react';
import { RouterLink, RouterOutlet, RouterProvider } from '@joinbud/react/router';
import {
  createBrowserLocation,
  createNavigation,
  createRouteMatcher,
  defineRoutes,
} from '@joinbud/router';
import { CSPProvider } from '@joinbud/ui/csp';
import { PageHeader } from '@joinbud/ui/page';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuSub,
  SidebarProvider,
  SidebarTrigger,
} from '@joinbud/ui/sidebar';
import {
  CircleUserIcon,
  FolderIcon,
  KeyRoundIcon,
  LayoutGridIcon,
  LogOutIcon,
  ScrollTextIcon,
  UsersIcon,
} from 'lucide-react';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Account, Entrance, Mark, SignIn, UseLink } from './access.tsx';
import { Projects, Session } from './api.ts';
import { DraftPage, Drafts } from './drafts.tsx';
import { Feature } from './feature.tsx';
import { Features } from './features.tsx';
import { Audit, History } from './history.tsx';
import { Problem } from './kit.tsx';
import { provideNavigate } from './navigate.ts';
import { Journal, Keys, People } from './people.tsx';
import { DefinitionPage, Definitions, Home, ProjectPage } from './project.tsx';
import { Scoped, scoped, scopeHref } from './scope.tsx';

function Navigation() {
  const session = useInject(Session);
  const user = useSignalValue(session.user);
  const overview = useSignalValue(useInject(Projects).value);
  return (
    <>
      <SidebarHeader>
        <Brand />
      </SidebarHeader>
      <SidebarContent aria-label="Main">
        <SidebarMenu>
          <SidebarMenuButton render={<RouterLink href="/" />}>
            <LayoutGridIcon />
            Projects
          </SidebarMenuButton>
        </SidebarMenu>
        {overview?.projects.map(({ name, environments }) => (
          <SidebarMenu key={name}>
            <SidebarMenuButton render={<RouterLink href={`/p/${encodeURIComponent(name)}`} />}>
              <FolderIcon />
              {name}
            </SidebarMenuButton>
            <li>
              <SidebarMenuSub aria-label={`Environments of ${name}`}>
                {environments.map((environment) => (
                  <SidebarMenuButton
                    key={environment.name}
                    render={
                      <RouterLink
                        href={scopeHref({ project: name, environment: environment.name })}
                      />
                    }
                  >
                    {environment.name}
                  </SidebarMenuButton>
                ))}
              </SidebarMenuSub>
            </li>
          </SidebarMenu>
        ))}
        {user?.admin && (
          <SidebarGroup label="Server">
            <SidebarMenuButton render={<RouterLink href="/people" />}>
              <UsersIcon />
              People
            </SidebarMenuButton>
            <SidebarMenuButton render={<RouterLink href="/keys" />}>
              <KeyRoundIcon />
              API keys
            </SidebarMenuButton>
            <SidebarMenuButton render={<RouterLink href="/journal" />}>
              <ScrollTextIcon />
              Journal
            </SidebarMenuButton>
          </SidebarGroup>
        )}
      </SidebarContent>
      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuButton render={<RouterLink href="/account" />}>
            <CircleUserIcon />
            <span>
              <span className="sr-only">Account of </span>
              {user?.name}
            </span>
          </SidebarMenuButton>
          <SidebarMenuButton onClick={() => void session.signOut()}>
            <LogOutIcon />
            Sign out
          </SidebarMenuButton>
        </SidebarMenu>
      </SidebarFooter>
    </>
  );
}

const Brand = () => (
  <RouterLink href="/" className="flex items-center gap-2 font-semibold">
    <Mark /> JoinBud Gate
  </RouterLink>
);

function Shell() {
  const projects = useInject(Projects);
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
      <header className="sticky top-0 z-10 flex h-14 items-center gap-2 border-b bg-background px-4 md:hidden">
        <SidebarTrigger className="-ml-2" />
        <Brand />
      </header>
      <Sidebar title="Navigation">
        <Navigation />
      </Sidebar>
      <main id="main" tabIndex={-1} className="min-w-0 flex-1 outline-none">
        <div className="mx-auto flex max-w-5xl flex-col gap-6 px-4 py-6 md:px-8 md:py-8">
          <RouterOutlet />
        </div>
      </main>
    </SidebarProvider>
  );
}

const NotFound = () => <PageHeader description="This page does not exist.">Not found</PageHeader>;

const routes = defineRoutes([
  {
    id: 'shell',
    path: '',
    component: Shell,
    children: [
      { id: 'home', path: '', component: Home },
      { id: 'people', path: 'people', component: People },
      { id: 'keys', path: 'keys', component: Keys },
      { id: 'journal', path: 'journal', component: Journal },
      { id: 'account', path: 'account', component: Account },
      { id: 'project', path: 'p/:project', component: ProjectPage },
      { id: 'definitions', path: 'p/:project/definitions', component: Definitions },
      { id: 'definition', path: 'p/:project/definitions/:feature', component: DefinitionPage },
      { id: 'newFeature', path: 'p/:project/new-feature', component: DefinitionPage },
      {
        id: 'scope',
        path: 'p/:project/e/:environment',
        component: Scoped,
        children: [
          { id: 'features', path: '', component: scoped(Features) },
          { id: 'feature', path: 'features/:feature', component: scoped(Feature) },
          { id: 'drafts', path: 'drafts', component: scoped(Drafts) },
          { id: 'draft', path: 'drafts/:draft', component: scoped(DraftPage) },
          { id: 'history', path: 'history', component: scoped(History) },
          { id: 'audit', path: 'audit', component: scoped(Audit) },
        ],
      },
      { id: 'missing', path: '**', component: NotFound },
    ],
  },
]);

const root = createInjector();
const nav = createNavigation(createRouteMatcher(routes, { rootId: 'gate' }), {
  injector: root,
  location: createBrowserLocation(window, 'gate'),
});
provideNavigate((href, options) => nav.navigate(href, options));

/** A link such as `/setup#code=…`. The code leaves the address at once, so that nobody copies it. */
const link = /^\/(setup|join)$/.exec(location.pathname);
const code = new URLSearchParams(location.hash.slice(1)).get('code') ?? '';
if (link) history.replaceState(null, '', '/');
await nav.navigate(location.pathname + location.search + location.hash, { history: 'replace' });

function App() {
  const session = useInject(Session);
  const user = useSignalValue(session.user);
  const [pending, setPending] = useState(link !== null);
  const [failure, setFailure] = useState<unknown>();
  useEffect(() => {
    session.load().catch(setFailure);
  }, [session]);
  if (pending)
    return <UseLink first={link?.[1] === 'setup'} code={code} done={() => setPending(false)} />;
  if (failure !== undefined)
    return (
      <Entrance title="JoinBud Gate">
        <Problem error={failure} />
      </Entrance>
    );
  if (user === undefined) return null;
  // The key drops everything one person loaded before another signs in.
  return user ? <RouterProvider key={user.name} navigation={nav} title={titleOf} /> : <SignIn />;
}

const titleOf = ({ plan }: { plan: { matches: readonly { params: object }[] } }) => {
  const names = Object.values(plan.matches.at(-1)?.params ?? {}).reverse();
  return [...names, 'JoinBud Gate'].join(' · ');
};

const element = document.getElementById('root');
if (!element) throw new Error('Missing root');
createRoot(element).render(
  <StrictMode>
    {/* The policy of the server allows no style elements. */}
    <CSPProvider disableStyleElements>
      <InjectionProvider injector={root}>
        <App />
      </InjectionProvider>
    </CSPProvider>
  </StrictMode>,
);
