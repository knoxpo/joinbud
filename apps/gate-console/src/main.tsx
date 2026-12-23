import { createInjector } from '@joinbud/di';
import { InjectionProvider, useInject, useSignalValue } from '@joinbud/react';
import { RouterLink, RouterOutlet, RouterProvider } from '@joinbud/react/router';
import {
  createBrowserLocation,
  createNavigation,
  createRouteMatcher,
  defineRoutes,
} from '@joinbud/router';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Account, Mark, SignIn, UseLink } from './access.tsx';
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
    <nav aria-label="Main">
      <ul>
        <li>
          <RouterLink href="/">Projects</RouterLink>
          <ul>
            {overview?.projects.map(({ name, environments }) => (
              <li key={name}>
                <RouterLink href={`/p/${encodeURIComponent(name)}`}>{name}</RouterLink>
                <ul>
                  {environments.map((environment) => (
                    <li key={environment.name}>
                      <RouterLink
                        href={scopeHref({ project: name, environment: environment.name })}
                      >
                        {environment.name}
                      </RouterLink>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </li>
        {user?.admin && (
          <>
            <li>
              <RouterLink href="/people">People</RouterLink>
            </li>
            <li>
              <RouterLink href="/keys">API keys</RouterLink>
            </li>
            <li>
              <RouterLink href="/journal">Journal</RouterLink>
            </li>
          </>
        )}
        <li>
          <RouterLink href="/account">Account of {user?.name}</RouterLink>
        </li>
      </ul>
      <button type="button" onClick={() => void session.signOut()}>
        Sign out
      </button>
    </nav>
  );
}

function Shell() {
  const projects = useInject(Projects);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    projects.activate();
    return () => projects.deactivate();
  }, [projects]);
  return (
    <div className="shell">
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header>
        <RouterLink href="/" className="brand">
          <Mark /> JoinBud Gate
        </RouterLink>
        <button
          type="button"
          className="menu"
          aria-expanded={open}
          aria-controls="navigation"
          onClick={() => setOpen(!open)}
        >
          Menu
        </button>
        {/* Choosing a page closes the menu of a small screen. */}
        {/* biome-ignore lint/a11y/noStaticElementInteractions: the links inside are the controls */}
        {/* biome-ignore lint/a11y/useKeyWithClickEvents: links send a click for the keyboard too */}
        <div
          id="navigation"
          className={open ? 'open' : undefined}
          onClick={(event) => {
            if (event.target instanceof HTMLAnchorElement) setOpen(false);
          }}
        >
          <Navigation />
        </div>
      </header>
      <main id="main" tabIndex={-1}>
        <RouterOutlet />
      </main>
    </div>
  );
}

const NotFound = () => (
  <>
    <h1 tabIndex={-1}>Not found</h1>
    <p>This page does not exist.</p>
  </>
);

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
      <main className="card">
        <h1>JoinBud Gate</h1>
        <Problem error={failure} />
      </main>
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
    <InjectionProvider injector={root}>
      <App />
    </InjectionProvider>
  </StrictMode>,
);
