import { createInjector } from '@joinbud/di';
import { AdminError } from '@joinbud/gate-admin';
import { InjectionProvider, useInject, useSignalValue } from '@joinbud/react';
import { RouterProvider } from '@joinbud/react/router';
import {
  createBrowserLocation,
  createNavigation,
  createRouteMatcher,
  defineRoutes,
} from '@joinbud/router';
import { Button } from '@joinbud/ui/button';
import { CSPProvider } from '@joinbud/ui/csp';
import { PageHeader } from '@joinbud/ui/page';
import { restoreTheme } from '@joinbud/ui/theme';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Account, Entrance, SignIn, UseLink } from './access.tsx';
import { Session } from './api.ts';
import { Attributes } from './attributes.tsx';
import { Audit, ProjectAudit } from './audit.tsx';
import { EnvironmentCalendar, ProjectCalendar } from './calendar.tsx';
import { Compare, CompareFeature, ComparePeople } from './compare.tsx';
import { DefinitionPage } from './definition.tsx';
import { ClosedDrafts, DraftPage, Drafts, MovedDrafts, Scheduled } from './drafts.tsx';
import { ExperimentPage, Experiments } from './experiments.tsx';
import { Feature } from './feature.tsx';
import { Features } from './features.tsx';
import { History } from './history.tsx';
import { Identities } from './identities.tsx';
import { Connections, Integrations } from './integrations.tsx';
import { Problem } from './kit.tsx';
import { LabsPage } from './labs.tsx';
import { Lifecycle } from './lifecycle.tsx';
import { Metrics } from './metrics.tsx';
import { provideNavigation } from './navigate.ts';
import { ProjectPage, TenantPage } from './overview.tsx';
import { Journal, Keys, People } from './people.tsx';
import { Pipelines } from './pipelines.tsx';
import { Environments, Home, ProjectFeatures, Tenants } from './project.tsx';
import { Relations } from './relations.tsx';
import { Scoped, scoped, useScope } from './scope.tsx';
import { SegmentPage, Segments } from './segments.tsx';
import { ProjectSettings } from './settings.tsx';
import { Shell } from './shell.tsx';
import { Capabilities, Rules } from './targeting.tsx';
import { TestPage } from './test.tsx';
import { Visibility } from './visibility.tsx';
import { SHARED } from './words.ts';

const NotFound = () => <PageHeader description="This page does not exist.">Not found</PageHeader>;

/** Shared segments have no features. */
const Start = () => (useScope().environment === SHARED ? <Segments /> : <Features />);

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
      { id: 'environments', path: 'p/:project/environments', component: Environments },
      { id: 'tenants', path: 'p/:project/tenants', component: Tenants },
      { id: 'tenant', path: 'p/:project/tenants/:tenant', component: TenantPage },
      { id: 'definitions', path: 'p/:project/features', component: ProjectFeatures },
      { id: 'definition', path: 'p/:project/features/:feature', component: DefinitionPage },
      { id: 'attributes', path: 'p/:project/targeting', component: Attributes },
      { id: 'capabilities', path: 'p/:project/targeting/capabilities', component: Capabilities },
      { id: 'rules', path: 'p/:project/targeting/rules', component: Rules },
      { id: 'labs', path: 'p/:project/labs', component: LabsPage },
      { id: 'relations', path: 'p/:project/relations', component: Relations },
      { id: 'visibility', path: 'p/:project/visibility', component: Visibility },
      { id: 'test', path: 'p/:project/test', component: TestPage },
      { id: 'lifecycle', path: 'p/:project/lifecycle', component: Lifecycle },
      { id: 'compare', path: 'p/:project/compare', component: Compare },
      { id: 'compare-feature', path: 'p/:project/compare/feature', component: CompareFeature },
      { id: 'compare-people', path: 'p/:project/compare/people', component: ComparePeople },
      { id: 'pipelines', path: 'p/:project/pipelines', component: Pipelines },
      { id: 'integrations', path: 'p/:project/integrations', component: Integrations },
      { id: 'project-calendar', path: 'p/:project/calendar', component: ProjectCalendar },
      { id: 'project-audit', path: 'p/:project/audit', component: ProjectAudit },
      { id: 'settings', path: 'p/:project/settings', component: ProjectSettings },
      {
        id: 'scope',
        path: 'p/:project/e/:environment',
        component: Scoped,
        children: [
          { id: 'features', path: '', component: scoped(Start) },
          { id: 'feature', path: 'features/:feature', component: scoped(Feature) },
          { id: 'segments', path: 'segments', component: scoped(Segments) },
          { id: 'segment', path: 'segments/:segment', component: scoped(SegmentPage) },
          { id: 'identities', path: 'identities', component: scoped(Identities) },
          { id: 'experiments', path: 'experiments', component: scoped(Experiments) },
          { id: 'experiment', path: 'experiments/:experiment', component: scoped(ExperimentPage) },
          { id: 'metrics', path: 'metrics', component: scoped(Metrics) },
          { id: 'connections', path: 'integrations', component: scoped(Connections) },
          { id: 'calendar', path: 'calendar', component: scoped(EnvironmentCalendar) },
          { id: 'drafts', path: 'change-requests', component: scoped(Drafts) },
          { id: 'closed', path: 'change-requests/closed', component: scoped(ClosedDrafts) },
          { id: 'draft', path: 'change-requests/:draft', component: scoped(DraftPage) },
          { id: 'scheduled', path: 'scheduled', component: scoped(Scheduled) },
          { id: 'old-drafts', path: 'drafts', component: scoped(MovedDrafts) },
          { id: 'old-draft', path: 'drafts/:draft', component: scoped(MovedDrafts) },
          { id: 'history', path: 'history', component: scoped(History) },
          { id: 'audit', path: 'audit', component: scoped(Audit) },
        ],
      },
      { id: 'missing', path: '**', component: NotFound },
    ],
  },
]);

restoreTheme();
// Browsers offer it for HTTPS and localhost only. The console works without it.
if (import.meta.env.PROD) navigator.serviceWorker?.register('/sw.js').catch(() => {});
const root = createInjector();
const nav = createNavigation(createRouteMatcher(routes, { rootId: 'gate' }), {
  injector: root,
  location: createBrowserLocation(window, 'gate'),
});
provideNavigation(nav);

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
        {failure instanceof AdminError ? (
          <Problem error={failure} />
        ) : (
          <p role="alert">The server cannot be reached.</p>
        )}
        <Button onClick={() => location.reload()}>Try again</Button>
      </Entrance>
    );
  if (user === undefined) return null;
  // The key drops everything one person loaded before another signs in.
  return user ? (
    <RouterProvider key={user.name} navigation={nav} title={titleOf} focus={heading} />
  ) : (
    <SignIn />
  );
}

/** A new page starts at its heading, except below a sidebar that is still open over it. */
const heading = () =>
  document.querySelector('[data-slot=sidebar][data-open]') ? null : document.querySelector('h1');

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
