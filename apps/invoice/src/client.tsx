import { createInjector } from '@joinbud/di';
import { RouterLink, RouterOutlet, RouterProvider, useRoute } from '@joinbud/react/router';
import {
  createBrowserLocation,
  createNavigation,
  createRouteMatcher,
  defineRoutes,
} from '@joinbud/router';
import { StrictMode, Suspense, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { invoice } from './model';

function Layout() {
  const [outcome, setOutcome] = useState('');
  return (
    <>
      <nav aria-label="Invoice navigation" className="invoice-nav">
        <RouterLink href={editorHref}>Editor</RouterLink>
        <RouterLink href={panelHref}>Inspect invoice</RouterLink>
        <RouterLink href={listHref} onResult={(result) => setOutcome(result.status)}>
          Invoice list
        </RouterLink>
      </nav>
      <output aria-label="Navigation outcome" className="invoice-nav-outcome">
        {outcome}
      </output>
      <Suspense fallback={<p>Loading route</p>}>
        <RouterOutlet />
      </Suspense>
      <aside>
        <RouterOutlet name="inspector" />
      </aside>
    </>
  );
}
function Inspector() {
  const route = useRoute();
  return <h2>Inspector for {String(route.data.label)}</h2>;
}
const routes = defineRoutes([
  {
    id: 'workspace',
    path: '',
    component: Layout,
    children: [
      {
        id: 'editor',
        path: '',
        providers: [invoice],
        loadComponent: () => import('./Editor'),
        canDeactivate: [(context) => !context.injector.get(invoice).dirty.peek()],
      },
      { id: 'list', path: 'list', component: () => <h1>All invoices</h1> },
      {
        id: 'invoiceInspector',
        outlet: 'inspector',
        path: 'summary',
        component: Inspector,
        resolve: { label: () => 'invoice' },
      },
    ],
  },
]);
const matcher = createRouteMatcher(routes, { rootId: 'invoice-app' });
const editorHref = await matcher.href({ routeId: 'editor' }),
  listHref = await matcher.href({ routeId: 'list' });
const editorPlan = await matcher.recognize(editorHref);
const parent = editorPlan.get('workspace');
if (!parent) throw new Error('Invoice layout missing');
const panelHref = await matcher.outletHref(editorPlan, parent, 'inspector', ['summary']);
const root = createInjector();
const nav = createNavigation(matcher, {
  injector: root,
  location: createBrowserLocation(window, 'invoice-app'),
});
const initial = await nav.navigate(location.pathname + location.search + location.hash, {
  history: 'replace',
});
if (initial.status !== 'committed') throw new Error('Initial invoice route unavailable');
const element = document.getElementById('invoice');
if (!element) throw new Error('Missing invoice host');
const app = createRoot(element);
app.render(
  <StrictMode>
    <RouterProvider navigation={nav} />
  </StrictMode>,
);
if (import.meta.hot)
  import.meta.hot.dispose(() => {
    app.unmount();
    nav.dispose();
    root.dispose();
  });
